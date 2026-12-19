import { cookies } from "next/headers";
import { getIronSession, type SessionOptions } from "iron-session";
import { and, eq } from "drizzle-orm";
import { firmMembers, firmOrgs, orgMembers } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { isAdminUser } from "@/lib/auth/admin";
import { adminFresh, checkSession, createSession, revokeSession, touchAdmin, type SessionRow } from "@/lib/auth/sessions";
import { HttpError } from "@/lib/api";
import { guestReader, type GuestSession, type Reader } from "@/lib/demo";

/**
 * sid: the server-side session record (SECURITY-BUILD §1.3); userId must match it. activeOrgId: the business last
 * switched to (v1.1 I). Every data route still checks membership itself.
 */
export type SessionData = { sid?: string; userId?: string; email?: string; isAdmin?: boolean; activeOrgId?: string } & GuestSession;
export type OAuthState = { verifier?: string; state?: string; nonce?: string; invite?: string; next?: string };

/** Secure cookies everywhere except a plain-http localhost dev server. */
export function secureCookies(appUrl: string = env().APP_URL): boolean {
  return !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(appUrl);
}

/** `__Host-` prefix when Secure: the browser then insists on Secure, Path=/ and no Domain. */
export function cookieName(name: "fs_session" | "fs_oauth", appUrl?: string): string {
  return secureCookies(appUrl) ? `__Host-${name}` : name;
}

const base = (): Omit<SessionOptions, "cookieName"> => ({
  password: env().SESSION_SECRET,
  cookieOptions: { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/" },
});

async function rawSession() {
  // The cookie lives no longer than the longest session; the record decides sooner (idle, revoked).
  return getIronSession<SessionData>(await cookies(), { ...base(), cookieName: cookieName("fs_session"), ttl: env().SESSION_ABS_HOURS * 3600 });
}

/**
 * The session for this request, already checked against its server-side record. If the record is missing, revoked,
 * idle too long, past its absolute limit or for another user, the user fields are dropped (the visitor is signed out;
 * a /demo guest part survives). The cookie is rewritten where Next allows it (route handlers), and ignored elsewhere.
 */
export async function getSession() {
  return (await getSessionInfo()).s;
}

export async function getSessionInfo(): Promise<{ s: Awaited<ReturnType<typeof rawSession>>; row: SessionRow | null }> {
  const s = await rawSession();
  if (!s.userId) return { s, row: null };
  const check = s.sid ? await checkSession(s.sid, s.userId) : ({ ok: false, reason: "missing" } as const);
  if (check.ok) return { s, row: check.row };
  delete s.sid;
  delete s.userId;
  delete s.email;
  delete s.isAdmin;
  delete s.activeOrgId;
  try {
    await s.save();
  } catch {
    // Server components can't set cookies; the dropped fields still apply to this request.
  }
  return { s, row: null };
}

/**
 * Sign-in (SECURITY-BUILD §1.2 step 6, session fixation): the old session (record and cookie, guest part included) is
 * thrown away and a new record is created; nothing is upgraded in place.
 */
export async function startUserSession(user: { id: string; email: string }, isAdmin: boolean, req?: Request, activeOrgId?: string) {
  const old = await rawSession();
  if (old.sid) await revokeSession(old.sid, "replaced_at_sign_in");
  old.destroy();
  const row = await createSession(user.id, req);
  const s = await rawSession();
  // Whatever the cookie store still reports for this request, start from nothing.
  for (const k of Object.keys(s) as (keyof SessionData)[]) delete s[k];
  Object.assign(s, { sid: row.id, userId: user.id, email: user.email, isAdmin, ...(activeOrgId ? { activeOrgId } : {}) });
  await s.save();
  return row;
}

/** Sign out this browser: revoke the record and clear the cookie. */
export async function endSession(reason = "sign_out") {
  const s = await rawSession();
  if (s.sid) await revokeSession(s.sid, reason);
  s.destroy();
}

/** Short-lived cookie holding the PKCE verifier, state and nonce between /start and /callback. */
export async function getOAuthState() {
  return getIronSession<OAuthState>(await cookies(), { ...base(), cookieName: cookieName("fs_oauth"), ttl: 600 });
}

export async function requireUser() {
  const s = await getSession();
  if (!s.userId) throw new HttpError(401, "Sign in with Xero first");
  return { userId: s.userId, email: s.email ?? "", isAdmin: Boolean(s.isAdmin), sid: s.sid! };
}

/** The signed-in user must be a member of this org (checked on the owner connection; RLS scopes the data after). */
export async function requireOrgMember(orgId: string) {
  const u = await requireUser();
  if (!/^[0-9a-f-]{36}$/i.test(orgId)) throw new HttpError(404, "Org not found");
  const db = await adminDb();
  const [m] = await db
    .select({ role: orgMembers.role })
    .from(orgMembers)
    .where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, u.userId)));
  if (m) return { ...u, role: m.role, via: "org" as const };
  // Practice plan: members of a firm that looks after this client can open it too.
  const [f] = await db
    .select({ firmId: firmOrgs.firmId })
    .from(firmOrgs)
    .innerJoin(firmMembers, and(eq(firmMembers.firmId, firmOrgs.firmId), eq(firmMembers.userId, u.userId)))
    .where(eq(firmOrgs.orgId, orgId))
    .limit(1);
  if (f) return { ...u, role: "member" as const, via: "firm" as const };
  if (!(await isAdminUser(u.userId))) throw new HttpError(404, "Org not found");
  return { ...u, role: "member" as const, via: "admin" as const };
}

/**
 * Read access (NEXT-STEPS P0.2): a signed-in member, or a /demo guest on the demo business. Use it on pages and GET
 * routes only; every write keeps requireOrgMember, which a guest can never pass (no userId).
 */
export async function requireOrgReader(orgId: string): Promise<Reader & { email: string; isAdmin: boolean }> {
  const s = await getSession();
  if (s.userId) {
    try {
      const m = await requireOrgMember(orgId);
      return { userId: m.userId, guestId: null, guest: false, role: m.role, email: m.email, isAdmin: m.isAdmin };
    } catch (e) {
      // A signed-in user who opened /demo reads the demo business as a guest (their own access is unchanged).
      if (!(e instanceof HttpError) || e.status !== 404 || s.guestOrgId !== orgId) throw e;
    }
  }
  return { ...guestReader(s, orgId), email: "", isAdmin: false };
}

/** The guest id when the visitor is a /demo guest on this org (for routes that keep guest answers apart). */
export async function guestOn(orgId: string): Promise<string | null> {
  const s = await getSession();
  if (s.userId && s.guestOrgId !== orgId) return null;
  if (s.userId && (await isMemberOf(s.userId, orgId))) return null;
  try {
    return guestReader(s, orgId).guestId;
  } catch {
    return null;
  }
}

async function isMemberOf(userId: string, orgId: string) {
  const [m] = await (await adminDb()).select({ r: orgMembers.role }).from(orgMembers).where(and(eq(orgMembers.orgId, orgId), eq(orgMembers.userId, userId)));
  return Boolean(m);
}

/** An admin whose admin session is too old or idle: they must sign in with Xero again (SECURITY-BUILD §1.3). */
export class AdminReauthError extends HttpError {
  constructor() {
    super(404, "Not found");
  }
}

/**
 * Admins only: users.is_admin AND ADMIN_EMAILS (live), on a session under ADMIN_ABS_HOURS old with an admin action
 * in the last ADMIN_IDLE_MIN. Anyone else gets 404, so admin routes aren't discoverable.
 */
export async function requireAdmin() {
  const { s, row } = await getSessionInfo();
  if (!s.userId || !row) throw new HttpError(401, "Sign in with Xero first");
  if (!(await isAdminUser(s.userId))) throw new HttpError(404, "Not found");
  if (!adminFresh(row)) throw new AdminReauthError();
  await touchAdmin(row);
  return { userId: s.userId, email: s.email ?? "", isAdmin: true, sid: row.id };
}
