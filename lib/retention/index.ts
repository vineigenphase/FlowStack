/**
 * Retention jobs (SECURITY-BUILD §3), run nightly. Every delete is by age or status only; nothing here reads ledger
 * values. Each job returns how many rows (or businesses) it removed, for the cron response and the audit log.
 *
 * | What                         | Kept for                                   |
 * |------------------------------|--------------------------------------------|
 * | a disconnected business      | next nightly run, so within 24 h (30 days after Xero drops the grant) |
 * | supplier spend               | 24 months                                  |
 * | sessions                     | 90 days after they ended                   |
 * | review queue items (closed)  | 24 months after closing                    |
 * | guest actions                | 24 h (lib/demo purgeGuests)                |
 * | rate-limit buckets           | 1 day idle (lib/http/rate-limit)           |
 * | audit log                    | not purged here: at least 13 months (S8); Phase 5 sets the policy |
 */
import { and, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import { orgs, reviewQueue, sessions, supplierSpend, xeroConnections } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { audit } from "@/lib/audit";
import { limits } from "@/lib/auth/sessions";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * After a disconnect here (status revoked): deleted at the next nightly run, so always within 24 h (SECURITY-BUILD §3;
 * the /connect page promises we delete the data when you disconnect).
 */
export const DELETE_AFTER_REVOKE_MS = 0;
/**
 * After Xero drops the grant (invalid_grant: disconnected in Xero, or unused for 60 days). Longer, because a fault
 * on our side looks the same and the business would lose its own answers (feedback, overrides, reviews). OWNER DECISION.
 */
export const DELETE_AFTER_ERROR_MS = 30 * DAY;

function monthsAgo(now: Date, n: number): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - n, 1));
}

/**
 * Businesses due for deletion: real (not sample), with at least one Xero connection, none of them active, and every
 * one stopped long enough ago. Reconnecting in time sets the connection active again and cancels the deletion.
 */
export async function orgsDueForDeletion(now = new Date()): Promise<string[]> {
  const db = await adminDb();
  const stopped = sql`coalesce(${xeroConnections.disconnectedAt}, ${xeroConnections.updatedAt})`;
  const rows = await db
    .select({ orgId: xeroConnections.orgId })
    .from(xeroConnections)
    .innerJoin(orgs, sql`${orgs.id} = ${xeroConnections.orgId}`)
    .where(sql`${orgs.sample} = false`)
    .groupBy(xeroConnections.orgId)
    .having(
      sql`bool_and(
        (${xeroConnections.status} = 'revoked' and ${stopped} < ${new Date(now.getTime() - DELETE_AFTER_REVOKE_MS).toISOString()}::timestamptz)
        or (${xeroConnections.status} = 'error' and ${stopped} < ${new Date(now.getTime() - DELETE_AFTER_ERROR_MS).toISOString()}::timestamptz)
      )`,
    );
  return rows.map((r) => r.orgId);
}

/**
 * Delete each due business: the orgs row, and with it (ON DELETE CASCADE) everything held for it: connections,
 * statements, flags, supplier spend, answers, installs, reviews, quotes, subscriptions, queue items. One audit row
 * per business (id only, never its name). Contributions keep their row with org_id set to null.
 */
export async function purgeDisconnectedOrgs(now = new Date()): Promise<number> {
  const due = await orgsDueForDeletion(now);
  const db = await adminDb();
  let n = 0;
  for (const orgId of due) {
    await db.transaction(async (tx) => {
      // Re-check inside the transaction: a reconnect between the query and here keeps the business.
      const active = await tx
        .select({ id: xeroConnections.id })
        .from(xeroConnections)
        .where(and(sql`${xeroConnections.orgId} = ${orgId}`, sql`${xeroConnections.status} = 'active'`))
        .for("update");
      if (active.length) return;
      await tx.delete(orgs).where(sql`${orgs.id} = ${orgId}`);
      await audit({ actor: "system", action: "org.data_deleted", outcome: "success", orgId, source: "retention", reason: "disconnected" }, tx as never);
      n++;
    });
  }
  return n;
}

/** Supplier spend older than 24 months (whole months). */
export async function purgeOldSupplierSpend(now = new Date()): Promise<number> {
  const cutoff = monthsAgo(now, 24).toISOString().slice(0, 10);
  const gone = await (await adminDb()).delete(supplierSpend).where(lt(supplierSpend.month, cutoff)).returning({ id: supplierSpend.orgId });
  return gone.length;
}

/** Sessions that ended (revoked, idle or past their absolute limit) more than 90 days ago. */
export async function purgeOldSessions(now = new Date()): Promise<number> {
  const { idleMs, absMs } = limits();
  const keep = 90 * DAY;
  const gone = await (await adminDb())
    .delete(sessions)
    .where(
      or(
        and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, new Date(now.getTime() - keep))),
        lt(sessions.lastSeenAt, new Date(now.getTime() - keep - idleMs)),
        lt(sessions.createdAt, new Date(now.getTime() - keep - absMs)),
      ),
    )
    .returning({ id: sessions.id });
  return gone.length;
}

/** Review queue items closed (done or dismissed) more than 24 months ago. Open items are never purged. */
export async function purgeClosedQueueItems(now = new Date()): Promise<number> {
  const gone = await (await adminDb())
    .delete(reviewQueue)
    .where(and(inArray(reviewQueue.status, ["done", "dismissed"]), isNotNull(reviewQueue.resolvedAt), lt(reviewQueue.resolvedAt, monthsAgo(now, 24))))
    .returning({ id: reviewQueue.id });
  return gone.length;
}

export async function runRetention(now = new Date()) {
  return {
    orgsDeleted: await purgeDisconnectedOrgs(now),
    supplierSpend: await purgeOldSupplierSpend(now),
    sessions: await purgeOldSessions(now),
    queueItems: await purgeClosedQueueItems(now),
  };
}
