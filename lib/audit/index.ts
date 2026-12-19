/**
 * Audit events (SECURITY-BUILD §5.1, Xero S8). One helper so every event carries the same fields:
 * actor, action, outcome, reason code, org, request id, IP hash (HMAC, never the raw IP), user-agent family, source.
 * Never put tokens, codes, cookies or ledger values in `detail`.
 */
import { createHmac } from "node:crypto";
import { auditLog } from "@/db/schema";
import { adminDb, type Db } from "@/lib/db/client";
import { env } from "@/lib/env";

export type AuditInput = {
  /** user id, "admin:<user id>", "system", "guest:<id>", or "anonymous". */
  actor: string;
  action: string;
  outcome?: "success" | "failure";
  /** A short code, never free text from outside (e.g. "state_mismatch"). */
  reason?: string;
  orgId?: string | null;
  /** The route or job that wrote the event. */
  source?: string;
  requestId?: string;
  req?: Request;
  detail?: Record<string, unknown>;
};

/** HMAC-SHA256 of the IP with IP_HASH_SALT, 16 bytes hex. No salt set → no hash (the raw IP is never stored). */
export function ipHash(ip: string | null | undefined, salt: string = env().IP_HASH_SALT): string | null {
  if (!ip || !salt) return null;
  return createHmac("sha256", salt).update(ip.trim()).digest("hex").slice(0, 32);
}

/** The client IP as Vercel reports it (first x-forwarded-for hop), or null. */
export function clientIp(req: Request | undefined): string | null {
  const xf = req?.headers.get("x-forwarded-for");
  return xf ? (xf.split(",")[0]?.trim() ?? null) : (req?.headers.get("x-real-ip") ?? null);
}

/** Browser family only, so the log can't fingerprint a person. */
export function uaFamily(ua: string | null | undefined): string {
  if (!ua) return "unknown";
  if (/bot|crawl|spider|curl|wget|python|node-fetch|undici/i.test(ua)) return "bot";
  if (/Edg\//.test(ua)) return "edge";
  if (/OPR\/|Opera/.test(ua)) return "opera";
  if (/Firefox\//.test(ua)) return "firefox";
  if (/Chrome\//.test(ua)) return "chrome";
  if (/Safari\//.test(ua)) return "safari";
  return "other";
}

export async function audit(e: AuditInput, db?: Db): Promise<void> {
  db ??= await adminDb();
  const target: Record<string, unknown> = { ...(e.detail ?? {}) };
  if (e.outcome) target.outcome = e.outcome;
  if (e.reason) target.reason = e.reason;
  if (e.orgId) target.org_id = e.orgId;
  if (e.source) target.source = e.source;
  if (e.requestId) target.request_id = e.requestId;
  if (e.req) {
    const h = ipHash(clientIp(e.req));
    if (h) target.ip_hash = h;
    target.ua = uaFamily(e.req.headers.get("user-agent"));
  }
  await db.insert(auditLog).values({ actor: e.actor, action: e.action, target });
}
