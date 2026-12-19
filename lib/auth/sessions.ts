/**
 * Server-side session records (SECURITY-BUILD §1.3): create at sign-in, check on every request (revoked, idle,
 * absolute), slide last_seen_at at most once a minute, revoke one or all, and admin freshness for re-auth.
 * Owner connection only.
 */
import { and, desc, eq, isNull, ne } from "drizzle-orm";
import { sessions } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { audit, clientIp, ipHash, uaFamily } from "@/lib/audit";

export type SessionRow = typeof sessions.$inferSelect;
export type SessionCheck = { ok: true; row: SessionRow } | { ok: false; reason: "missing" | "revoked" | "idle" | "absolute" | "user_mismatch" };

const MIN = 60_000;
const SLIDE_MS = MIN;
const CACHE_MS = 2_000;

export function limits() {
  const e = env();
  return {
    idleMs: e.SESSION_IDLE_MIN * MIN,
    absMs: e.SESSION_ABS_HOURS * 60 * MIN,
    adminIdleMs: e.ADMIN_IDLE_MIN * MIN,
    adminAbsMs: e.ADMIN_ABS_HOURS * 60 * MIN,
  };
}

// A request reads the session several times (page + guards); a 2 s cache keeps that to one query. Revocation is
// therefore seen within 2 s on a warm instance and at once everywhere else.
const cache = new Map<string, { at: number; check: SessionCheck }>();
export function clearSessionCache() {
  cache.clear();
}

export async function createSession(userId: string, req?: Request): Promise<SessionRow> {
  const [row] = await (await adminDb())
    .insert(sessions)
    .values({ userId, ipHash: ipHash(clientIp(req)), ua: uaFamily(req?.headers.get("user-agent")) })
    .returning();
  return row!;
}

/** Pure: is this record still usable at `now`? */
export function judge(row: SessionRow | undefined, userId: string, now: number): SessionCheck {
  if (!row) return { ok: false, reason: "missing" };
  if (row.userId !== userId) return { ok: false, reason: "user_mismatch" };
  if (row.revokedAt) return { ok: false, reason: "revoked" };
  const l = limits();
  if (now - row.createdAt.getTime() > l.absMs) return { ok: false, reason: "absolute" };
  if (now - row.lastSeenAt.getTime() > l.idleMs) return { ok: false, reason: "idle" };
  return { ok: true, row };
}

export async function checkSession(sid: string, userId: string, now = Date.now()): Promise<SessionCheck> {
  if (!/^[0-9a-f-]{36}$/i.test(sid)) return { ok: false, reason: "missing" };
  const hit = cache.get(sid);
  if (hit && now - hit.at < CACHE_MS) return hit.check.ok && hit.check.row.userId !== userId ? { ok: false, reason: "user_mismatch" } : hit.check;
  const db = await adminDb();
  const [row] = await db.select().from(sessions).where(eq(sessions.id, sid));
  let check = judge(row, userId, now);
  if (!check.ok && (check.reason === "idle" || check.reason === "absolute") && row && !row.revokedAt) {
    const ended = await db
      .update(sessions)
      .set({ revokedAt: new Date(now), revokeReason: check.reason })
      .where(and(eq(sessions.id, sid), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    // Only the request that actually ended it writes the event (concurrent requests race to the same update).
    if (ended.length) await audit({ actor: row.userId, action: "auth.session_expired", outcome: "success", reason: check.reason, source: "sessions" });
  }
  if (check.ok && now - check.row.lastSeenAt.getTime() > SLIDE_MS) {
    const [slid] = await db.update(sessions).set({ lastSeenAt: new Date(now) }).where(eq(sessions.id, sid)).returning();
    if (slid) check = { ok: true, row: slid };
  }
  if (cache.size > 5_000) cache.clear();
  cache.set(sid, { at: now, check });
  return check;
}

export async function revokeSession(sid: string, reason: string) {
  cache.delete(sid);
  await (await adminDb()).update(sessions).set({ revokedAt: new Date(), revokeReason: reason }).where(and(eq(sessions.id, sid), isNull(sessions.revokedAt)));
}

/** Sign out everywhere (optionally keeping one session). Returns how many were revoked. */
export async function revokeAllForUser(userId: string, reason: string, exceptSid?: string): Promise<number> {
  cache.clear();
  const where = exceptSid
    ? and(eq(sessions.userId, userId), isNull(sessions.revokedAt), ne(sessions.id, exceptSid))
    : and(eq(sessions.userId, userId), isNull(sessions.revokedAt));
  const rows = await (await adminDb()).update(sessions).set({ revokedAt: new Date(), revokeReason: reason }).where(where).returning({ id: sessions.id });
  if (rows.length) {
    await audit({ actor: userId, action: "auth.sessions_revoked", outcome: "success", reason, source: "sessions", detail: { count: rows.length, kept_current: Boolean(exceptSid) } });
  }
  return rows.length;
}

/** Admin rights need a session under ADMIN_ABS_HOURS old with an admin action in the last ADMIN_IDLE_MIN. */
export function adminFresh(row: SessionRow, now = Date.now()): boolean {
  const l = limits();
  const lastAdmin = (row.adminSeenAt ?? row.createdAt).getTime();
  return now - row.createdAt.getTime() <= l.adminAbsMs && now - lastAdmin <= l.adminIdleMs;
}

export async function touchAdmin(row: SessionRow, now = Date.now()) {
  if (row.adminSeenAt && now - row.adminSeenAt.getTime() < SLIDE_MS) return;
  cache.delete(row.id);
  await (await adminDb()).update(sessions).set({ adminSeenAt: new Date(now) }).where(eq(sessions.id, row.id));
}

/** Active sessions for Settings (newest first). */
export async function listSessions(userId: string, now = Date.now()) {
  const rows = await (await adminDb())
    .select()
    .from(sessions)
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)))
    .orderBy(desc(sessions.lastSeenAt))
    .limit(50);
  return rows.filter((r) => judge(r, userId, now).ok).map((r) => ({ id: r.id, createdAt: r.createdAt, lastSeenAt: r.lastSeenAt, ua: r.ua ?? "unknown" }));
}
