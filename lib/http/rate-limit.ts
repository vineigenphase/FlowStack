/**
 * Rate limits (SECURITY-BUILD §2.4): a token bucket per key in Postgres, spent with one atomic upsert, so concurrent
 * requests can't overspend. Over the limit → 429 with Retry-After, logged; on auth routes also audit-logged.
 */
import { createHmac } from "node:crypto";
import { lt, sql } from "drizzle-orm";
import { rateLimits } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { HttpError } from "@/lib/api";
import { log } from "@/lib/log";
import { audit, clientIp } from "@/lib/audit";
import { raiseAlert } from "@/lib/security/alerts";

export type Limit = { capacity: number; perSeconds: number };

/** SECURITY-BUILD §2.4. Capacity = the burst; it refills evenly over perSeconds. */
export const LIMITS = {
  auth: { capacity: 10, perSeconds: 60 },
  waitlist: { capacity: 5, perSeconds: 3600 },
  report: { capacity: 10, perSeconds: 3600 },
  feedback: { capacity: 60, perSeconds: 60 },
  refresh: { capacity: 6, perSeconds: 3600 },
  dev: { capacity: 60, perSeconds: 60 },
  csp: { capacity: 60, perSeconds: 60 },
} satisfies Record<string, Limit>;
export type Bucket = keyof typeof LIMITS;

export class RateLimitError extends HttpError {
  constructor(public retryAfter: number) {
    super(429, "Too many requests. Try again shortly.", undefined, "RATE_LIMITED");
  }
}

/** The client's IP as an HMAC (IP_HASH_SALT, else SESSION_SECRET): never stored raw. */
export function ipKey(req: Request): string {
  const ip = clientIp(req) ?? "unknown";
  const salt = env().IP_HASH_SALT || env().SESSION_SECRET || "flowstack-local";
  return createHmac("sha256", salt).update(ip).digest("hex").slice(0, 32);
}

/** Spends one token from `bucket:who`. Returns the tokens left, or the seconds to wait when empty. */
export async function take(bucket: Bucket, who: string, now = new Date()): Promise<{ ok: true; left: number } | { ok: false; retryAfter: number }> {
  const { capacity, perSeconds } = LIMITS[bucket];
  const refill = capacity / perSeconds; // tokens per second
  const key = `${bucket}:${who}`;
  const db = await adminDb();
  // New key: full bucket minus this request. Existing: refill for the time passed (capped), minus this request,
  // floored at -1 so a flood doesn't push the wait out forever.
  const [row] = await db
    .insert(rateLimits)
    .values({ key, tokens: capacity - 1, updatedAt: now })
    .onConflictDoUpdate({
      target: rateLimits.key,
      set: {
        tokens: sql`greatest(-1, least(${capacity}::float8, ${rateLimits.tokens} + extract(epoch from (${now.toISOString()}::timestamptz - ${rateLimits.updatedAt})) * ${refill}::float8) - 1)`,
        updatedAt: now,
      },
    })
    .returning({ tokens: rateLimits.tokens });
  const left = row!.tokens;
  if (left >= 0) return { ok: true, left };
  return { ok: false, retryAfter: Math.max(1, Math.ceil(-left / refill)) };
}

/** Throws RateLimitError (429 + Retry-After) when `bucket:who` is empty. */
export async function rateLimit(bucket: Bucket, who: string, req?: Request): Promise<void> {
  const r = await take(bucket, who);
  if (r.ok) return;
  const route = req ? new URL(req.url).pathname : undefined;
  log.warn({ bucket, route, retryAfter: r.retryAfter }, "rate limited");
  if (bucket === "auth") {
    await audit({ actor: "anonymous", action: "auth.rate_limited", outcome: "failure", reason: "rate_limited", source: route, req }).catch(() => {});
    // §5.3: 429s on auth alert at once (one an hour per route; the audit rows keep the count).
    await raiseAlert("auth_rate_limited", route ?? "auth");
  }
  throw new RateLimitError(r.retryAfter);
}

/** Nightly: forget buckets idle for a day. */
export async function purgeRateLimits(now = new Date()): Promise<number> {
  const rows = await (await adminDb())
    .delete(rateLimits)
    .where(lt(rateLimits.updatedAt, new Date(now.getTime() - 86_400_000)))
    .returning({ key: rateLimits.key });
  return rows.length;
}
