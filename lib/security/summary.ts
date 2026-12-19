/**
 * Nightly security check (SECURITY-BUILD §5.3): verify the audit chain (alert if broken) and put a summary of the last
 * 24 hours in the review queue (dev rail's review box) as a `security_summary` item. High priority when anything alerted
 * or the chain is broken. Counts only: no emails, IP hashes or ledger data in the item.
 */
import { and, gte, sql } from "drizzle-orm";
import { auditLog } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { enqueue } from "@/lib/queue/enqueue";
import { verifyAuditChain } from "@/lib/audit/verify";
import { raiseAlert } from "./alerts";

const DAY = 86_400_000;

export type SecuritySummary = {
  date: string;
  chain: { ok: boolean; rows: number; breaks: number };
  signIns: { ok: number; failed: number };
  rateLimited: number;
  invalidGrant: number;
  xero401: number;
  cspSampled: number;
  disconnected: number;
  deleted: number;
  alerts: Record<string, number>;
};

export async function securitySummary(now = new Date()): Promise<SecuritySummary> {
  const db = await adminDb();
  const since = new Date(now.getTime() - DAY);
  const rows = await db
    .select({
      action: auditLog.action,
      outcome: sql<string | null>`${auditLog.target}->>'outcome'`,
      alert: sql<string | null>`${auditLog.target}->>'alert'`,
      n: sql<number>`count(*)::int`,
    })
    .from(auditLog)
    .where(and(gte(auditLog.at, since)))
    .groupBy(auditLog.action, sql`${auditLog.target}->>'outcome'`, sql`${auditLog.target}->>'alert'`);
  const count = (action: string, outcome?: string) =>
    rows.filter((r) => r.action === action && (outcome === undefined || r.outcome === outcome)).reduce((s, r) => s + Number(r.n), 0);
  const alerts: Record<string, number> = {};
  for (const r of rows) if (r.action === "security.alert" && r.alert) alerts[r.alert] = (alerts[r.alert] ?? 0) + Number(r.n);

  const chain = await verifyAuditChain();
  return {
    date: now.toISOString().slice(0, 10),
    chain: { ok: chain.ok, rows: chain.rows, breaks: chain.breaks.length },
    signIns: { ok: count("auth.sign_in", "success"), failed: count("auth.sign_in", "failure") },
    rateLimited: count("auth.rate_limited"),
    invalidGrant: count("xero.token_refresh_failed"),
    xero401: count("xero.unauthorized"),
    cspSampled: count("csp.violation"),
    disconnected: count("xero.disconnected"),
    deleted: count("org.data_deleted"),
    alerts,
  };
}

export function summaryText(s: SecuritySummary): string {
  const alertList = Object.entries(s.alerts).map(([k, n]) => `${k} ×${n}`).join(", ");
  return [
    s.chain.ok ? `Audit chain OK (${s.chain.rows} rows).` : `AUDIT CHAIN BROKEN: ${s.chain.breaks} problem(s). Run pnpm audit:verify.`,
    `Last 24 h: ${s.signIns.ok} sign-ins, ${s.signIns.failed} failed; ${s.rateLimited} auth rate limits; ${s.invalidGrant} Xero invalid_grant; ${s.xero401} Xero 401s after refresh; ${s.cspSampled} CSP reports (sampled 1 in 20); ${s.disconnected} disconnects; ${s.deleted} businesses deleted.`,
    alertList ? `Alerts: ${alertList}.` : "No alerts.",
  ].join(" ");
}

/** Run from the nightly cron. */
export async function nightlySecurity(now = new Date()) {
  const s = await securitySummary(now);
  if (!s.chain.ok) await raiseAlert("audit_chain_broken", "audit_log", { breaks: s.chain.breaks }, now);
  const urgent = !s.chain.ok || Object.keys(s.alerts).length > 0;
  await enqueue({ kind: "security_summary", orgId: null, ref: { date: s.date }, reason: summaryText(s), priority: urgent ? "high" : "normal" });
  return s;
}
