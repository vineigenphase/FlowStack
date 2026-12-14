/**
 * Incident containment (SECURITY-BUILD §5.4), used by `pnpm incident:revoke-all` and `pnpm incident:rotate`.
 *
 * Revoked Xero access is marked status `error` (as if Xero had dropped it), not `revoked`: `revoked` means "the
 * business disconnected" and retention deletes those within 24 h, which an incident must not trigger. With `error`,
 * retention deletes after 30 days unless the business reconnects (lib/retention DELETE_AFTER_ERROR_MS); the runbook
 * says to tell businesses to reconnect.
 */
import { and, isNotNull, isNull, ne } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { sessions, xeroConnections } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { open } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { revokeRefreshToken } from "@/lib/xero/oauth";

export const INCIDENT_ERROR = "incident: access revoked by FlowStack, reconnect Xero";

/** Revoke every refresh token at Xero (one per grant) and delete our copies. Xero-side failures are counted, not fatal. */
export async function revokeAllXero(deps: { fetchImpl?: typeof fetch; actor?: string } = {}) {
  const db = await adminDb();
  const conns = await db
    .select({ id: xeroConnections.id, grantKey: xeroConnections.grantKey, encRefresh: xeroConnections.encRefresh, keyVersion: xeroConnections.keyVersion })
    .from(xeroConnections)
    .where(ne(xeroConnections.status, "revoked"));
  const grants = new Map<string, (typeof conns)[number]>();
  for (const c of conns) if (c.encRefresh && !grants.has(c.grantKey)) grants.set(c.grantKey, c);

  let revokedAtXero = 0;
  let xeroFailures = 0;
  for (const c of grants.values()) {
    try {
      await revokeRefreshToken(await open(c.encRefresh!, c.keyVersion), deps.fetchImpl);
      revokedAtXero++;
    } catch {
      xeroFailures++;
    }
  }
  const now = new Date();
  const wiped = await db
    .update(xeroConnections)
    .set({ encAccess: null, encRefresh: null, expiresAt: null, status: "error", lastError: INCIDENT_ERROR, disconnectedAt: now, updatedAt: now })
    .where(ne(xeroConnections.status, "revoked"))
    .returning({ id: xeroConnections.id });
  const result = { connections: wiped.length, grants: grants.size, revokedAtXero, xeroFailures };
  await audit({ actor: deps.actor ?? "system", action: "incident.xero_revoked_all", outcome: "success", source: "incident", detail: result });
  return result;
}

/** End every open session (everyone signs in again). */
export async function revokeAllSessions(actor = "system") {
  const rows = await (await adminDb())
    .update(sessions)
    .set({ revokedAt: new Date(), revokeReason: "incident" })
    .where(isNull(sessions.revokedAt))
    .returning({ id: sessions.id });
  await audit({ actor, action: "incident.sessions_revoked_all", outcome: "success", source: "incident", detail: { count: rows.length } });
  return rows.length;
}

/** Fresh values for the owner to put in Vercel: a SESSION_SECRET and the next TOKEN_ENC_KEYS key. Printed once, never stored. */
export function newSecrets() {
  return { sessionSecret: randomBytes(32).toString("base64url"), tokenKey: randomBytes(32).toString("base64") };
}

/** Businesses still holding Xero tokens (should be 0 right after revoke-all). */
export async function connectionsWithTokens() {
  const rows = await (await adminDb()).select({ id: xeroConnections.id }).from(xeroConnections).where(and(isNotNull(xeroConnections.encRefresh), ne(xeroConnections.status, "revoked")));
  return rows.length;
}
