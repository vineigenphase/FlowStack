/**
 * What the app tells the user about their Xero connection (SECURITY-BUILD §7.4, Xero certification "connection").
 *
 * - active: connected; Settings shows the organisation and a Disconnect button.
 * - lost: Xero stopped our access. A disconnect made in Xero revokes the refresh token, so the next call gets a 401,
 *   we force one refresh, Xero answers invalid_grant and lib/xero/tokens deadGrant() marks the connection `error`.
 *   A refresh token unused for 60 days ends the same way. Every org page shows a "Reconnect Xero" banner.
 * - disconnected: disconnected here (status `revoked`): the data is deleted at the next nightly run.
 * - none: never connected (the sample business, or a firm-only org).
 */
import { desc, eq } from "drizzle-orm";
import { xeroConnections } from "@/db/schema";
import { adminDb } from "@/lib/db/client";

export type ConnectionState =
  | { state: "active"; tenantId: string; since: Date | null }
  | { state: "lost"; tenantId: string; since: Date | null }
  | { state: "disconnected"; tenantId: string; since: Date | null }
  | { state: "none" };

export async function connectionState(orgId: string): Promise<ConnectionState> {
  const db = await adminDb();
  const rows = await db
    .select({ tenantId: xeroConnections.tenantId, status: xeroConnections.status, disconnectedAt: xeroConnections.disconnectedAt, updatedAt: xeroConnections.updatedAt })
    .from(xeroConnections)
    .where(eq(xeroConnections.orgId, orgId))
    .orderBy(desc(xeroConnections.updatedAt));
  const active = rows.find((r) => r.status === "active");
  if (active) return { state: "active", tenantId: active.tenantId, since: null };
  const r = rows[0];
  if (!r) return { state: "none" };
  const since = r.disconnectedAt ?? r.updatedAt;
  return r.status === "revoked" ? { state: "disconnected", tenantId: r.tenantId, since } : { state: "lost", tenantId: r.tenantId, since };
}
