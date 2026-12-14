/**
 * Security alerts (SECURITY-BUILD §5.3). Crons here run daily, so alerts are checked when the event happens: each check
 * counts recent audit rows (index audit_log_action_at) and, over its threshold, raises an alert:
 *   - log.error with `alert: <key>` (a Vercel log drain or Sentry log alert can page the owner on it)
 *   - Sentry.captureMessage when SENTRY_DSN is set (route Sentry alerts on tag `security_alert` to email/Slack)
 *   - an audit row `security.alert`, which is also the de-duplication record: one alert per key and subject an hour.
 * A check never throws: monitoring must not break sign-in.
 */
import { and, eq, gte, sql } from "drizzle-orm";
import { auditLog } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { audit } from "@/lib/audit";
import { log } from "@/lib/log";

const MIN = 60_000;
const HOUR = 60 * MIN;

export const THRESHOLDS = {
  /** 10+ failed sign-ins from one IP (hash) in 10 minutes. */
  signin_failures: { count: 10, windowMs: 10 * MIN },
  /** 5+ invalid_grant refresh failures in an hour, across all businesses. */
  invalid_grant_spike: { count: 5, windowMs: HOUR },
  /** 5+ Xero 401s that survived a token refresh, in an hour. Tune once we know normal. */
  xero_401: { count: 5, windowMs: HOUR },
} as const;

export type AlertKey =
  | keyof typeof THRESHOLDS
  | "auth_rate_limited"
  | "csp_own_script"
  | "admin_new_country"
  | "audit_chain_broken"
  | "auth_5xx";

const DEDUPE_MS = HOUR;

async function countSince(action: string, since: Date, extra?: ReturnType<typeof sql>) {
  const db = await adminDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(auditLog)
    .where(and(eq(auditLog.action, action), gte(auditLog.at, since), ...(extra ? [extra] : [])));
  return Number(r?.n ?? 0);
}

/** Raise an alert unless the same key + subject alerted in the last hour. Returns whether it was raised. */
export async function raiseAlert(key: AlertKey, subject: string, detail: Record<string, unknown> = {}, now = new Date()): Promise<boolean> {
  try {
    const recent = await countSince(
      "security.alert",
      new Date(now.getTime() - DEDUPE_MS),
      sql`${auditLog.target}->>'alert' = ${key} and ${auditLog.target}->>'subject' = ${subject}`,
    );
    if (recent) return false;
    await audit({ actor: "system", action: "security.alert", outcome: "failure", reason: key, source: "alerts", detail: { alert: key, subject, ...detail } });
    log.error({ alert: key, subject, ...detail }, "security alert");
    if (process.env.SENTRY_DSN) {
      const Sentry = await import("@sentry/nextjs");
      Sentry.captureMessage(`security alert: ${key}`, { level: "error", tags: { security_alert: key }, extra: { subject, ...detail } });
    }
    return true;
  } catch (e) {
    log.error({ err: (e as Error).name, alert: key }, "security alert check failed");
    return false;
  }
}

/** After a failed sign-in: 10+ from this IP hash in 10 minutes. No IP hash (no salt) → can't group, no alert. */
export async function checkSignInFailures(ipHash: string | null, now = new Date()) {
  if (!ipHash) return false;
  const t = THRESHOLDS.signin_failures;
  const n = await countSince("auth.sign_in", new Date(now.getTime() - t.windowMs), sql`${auditLog.target}->>'outcome' = 'failure' and ${auditLog.target}->>'ip_hash' = ${ipHash}`).catch(() => 0);
  return n >= t.count ? raiseAlert("signin_failures", ipHash, { count: n, window_min: t.windowMs / MIN }, now) : false;
}

/** After an invalid_grant: 5+ in the last hour across all businesses. */
export async function checkInvalidGrantSpike(now = new Date()) {
  const t = THRESHOLDS.invalid_grant_spike;
  const n = await countSince("xero.token_refresh_failed", new Date(now.getTime() - t.windowMs)).catch(() => 0);
  return n >= t.count ? raiseAlert("invalid_grant_spike", "all", { count: n }, now) : false;
}

/** After a Xero 401 that a refresh didn't fix. */
export async function checkXero401(now = new Date()) {
  const t = THRESHOLDS.xero_401;
  const n = await countSince("xero.unauthorized", new Date(now.getTime() - t.windowMs)).catch(() => 0);
  return n >= t.count ? raiseAlert("xero_401", "all", { count: n }, now) : false;
}

/**
 * An admin signed in from a country none of their earlier successful sign-ins came from (Vercel's
 * x-vercel-ip-country). The first sign-in with a country is the baseline, not an alert.
 */
export async function checkAdminCountry(userId: string, country: string | null, now = new Date()) {
  if (!country) return false;
  const db = await adminDb();
  const rows = await db
    .select({ country: sql<string>`${auditLog.target}->>'country'` })
    .from(auditLog)
    .where(and(eq(auditLog.action, "auth.sign_in"), eq(auditLog.actor, userId), sql`${auditLog.target}->>'outcome' = 'success'`, sql`${auditLog.target} ? 'country'`))
    .catch(() => [] as { country: string }[]);
  // The current sign-in is already written, so it's one of `all`.
  const all = rows.map((r) => r.country);
  const here = all.filter((c) => c === country).length;
  const elsewhere = all.length - here;
  // Seen here before (here > 1), or no other country on record yet (the first one is the baseline).
  if (here > 1 || elsewhere === 0) return false;
  return raiseAlert("admin_new_country", `${userId}:${country}`, { user_id: userId, country, known: [...new Set(all.filter((c) => c !== country))] }, now);
}

/** Vercel's country header (two letters), or null off Vercel. */
export function countryOf(req: Request | undefined): string | null {
  const c = req?.headers.get("x-vercel-ip-country");
  return c && /^[A-Z]{2}$/.test(c) ? c : null;
}
