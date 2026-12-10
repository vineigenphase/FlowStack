/**
 * SECURITY-BUILD §1.3: server-side sessions. Rotation at sign-in, idle and absolute expiry, revocation, sign out
 * everywhere, admin re-auth after 30 min idle / 12 h, and the cookie's name and flags.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

// A cookie jar standing in for next/headers cookies(); iron-session reads and writes through it.
const jar = new Map<string, { value: string; opts: Record<string, unknown> }>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)!.value } : undefined),
    getAll: () => [...jar].map(([name, c]) => ({ name, value: c.value })),
    set: (name: string | { name: string; value: string }, value?: string, opts?: Record<string, unknown>) => {
      const o = typeof name === "object" ? (name as { name: string; value: string } & Record<string, unknown>) : { name, value: value!, ...(opts ?? {}) };
      if (o.maxAge === 0 || o.value === "") jar.delete(o.name);
      else jar.set(o.name, { value: o.value, opts: o });
    },
    delete: (name: string) => jar.delete(name),
    has: (name: string) => jar.has(name),
  }),
}));

process.env.SESSION_SECRET = "s".repeat(40);
process.env.ADMIN_EMAILS = "admin@example.test";
process.env.APP_URL = "http://localhost:3000";

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const { sessions, users } = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const S = await import("@/lib/auth/session");
const R = await import("@/lib/auth/sessions");

let close: () => Promise<void>;
let member: { id: string; email: string };
let admin: { id: string; email: string };
const MIN = 60_000;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  member = (await db.insert(users).values({ email: "member@example.test", xeroUserId: "xu-m" }).returning())[0]!;
  admin = (await db.insert(users).values({ email: "admin@example.test", xeroUserId: "xu-a", isAdmin: true }).returning())[0]!;
});
afterAll(() => close());
beforeEach(() => {
  jar.clear();
  R.clearSessionCache();
});

const age = async (sid: string, f: { created?: number; seen?: number; admin?: number | null }) => {
  const now = Date.now();
  await (await adminDb())
    .update(sessions)
    .set({
      ...(f.created !== undefined ? { createdAt: new Date(now - f.created) } : {}),
      ...(f.seen !== undefined ? { lastSeenAt: new Date(now - f.seen) } : {}),
      ...(f.admin !== undefined ? { adminSeenAt: f.admin === null ? null : new Date(now - f.admin) } : {}),
    })
    .where(eq(sessions.id, sid));
  R.clearSessionCache();
};

describe("sign-in rotates the session", () => {
  it("a new record and cookie; the old record is revoked; a guest part doesn't carry over", async () => {
    const raw = await S.getSession();
    Object.assign(raw, { guestId: "11111111-1111-1111-1111-111111111111", guestOrgId: "22222222-2222-2222-2222-222222222222", guestUntil: Date.now() + 1e6 });
    await raw.save();
    const first = await S.startUserSession(member, false);
    const s1 = await S.getSession();
    expect(s1.sid).toBe(first.id);
    expect(s1.userId).toBe(member.id);
    expect(s1.guestId).toBeUndefined();

    const second = await S.startUserSession(member, false);
    expect(second.id).not.toBe(first.id);
    expect((await S.getSession()).sid).toBe(second.id);
    const [old] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, first.id));
    expect(old!.revokedAt).not.toBeNull();
    expect(old!.revokeReason).toBe("replaced_at_sign_in");
  });

  it("a cookie with a userId but no session record (pre-upgrade cookie) is signed out", async () => {
    const raw = await S.getSession();
    Object.assign(raw, { userId: member.id, email: member.email });
    await raw.save();
    R.clearSessionCache();
    expect((await S.getSession()).userId).toBeUndefined();
    await expect(S.requireUser()).rejects.toMatchObject({ status: 401 });
  });
});

describe("lifetimes", () => {
  it("idle over 8 hours → signed out, record revoked as idle", async () => {
    const row = await S.startUserSession(member, false);
    await age(row.id, { seen: 8 * 60 * MIN + MIN });
    await expect(S.requireUser()).rejects.toMatchObject({ status: 401 });
    const [r] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, row.id));
    expect(r!.revokeReason).toBe("idle");
  });

  it("older than 7 days → signed out even if active", async () => {
    const row = await S.startUserSession(member, false);
    await age(row.id, { created: 7 * 24 * 60 * MIN + MIN, seen: MIN });
    await expect(S.requireUser()).rejects.toMatchObject({ status: 401 });
  });

  it("activity slides last_seen_at, at most once a minute", async () => {
    const row = await S.startUserSession(member, false);
    await age(row.id, { seen: 2 * 60 * MIN });
    await S.requireUser();
    const [r] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, row.id));
    expect(Date.now() - r!.lastSeenAt.getTime()).toBeLessThan(5_000);
    expect(R.judge({ ...r!, lastSeenAt: new Date(Date.now() - 30_000) }, member.id, Date.now()).ok).toBe(true);
  });

  it("the cookie lives no longer than the absolute limit, is HttpOnly + SameSite=Lax", async () => {
    await S.startUserSession(member, false);
    const c = jar.get("fs_session")!;
    expect(c.opts).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    expect(c.opts.maxAge).toBeLessThanOrEqual(168 * 3600);
  });
});

describe("revocation", () => {
  it("a revoked session is refused", async () => {
    const row = await S.startUserSession(member, false);
    await R.revokeSession(row.id, "test");
    await expect(S.requireUser()).rejects.toMatchObject({ status: 401 });
  });

  it("sign out everywhere revokes every session of that user only", async () => {
    const a = await R.createSession(member.id);
    const b = await R.createSession(member.id);
    const c = await R.createSession(admin.id);
    const n = await R.revokeAllForUser(member.id, "sign_out_everywhere");
    expect(n).toBeGreaterThanOrEqual(2);
    const rows = await (await adminDb()).select().from(sessions);
    const by = (id: string) => rows.find((r) => r.id === id)!;
    expect(by(a.id).revokedAt).not.toBeNull();
    expect(by(b.id).revokedAt).not.toBeNull();
    expect(by(c.id).revokedAt).toBeNull();
  });

  it("a session record for another user is refused (cookie tampering can't swap users)", () => {
    const row = { id: "x", userId: admin.id, createdAt: new Date(), lastSeenAt: new Date(), adminSeenAt: null, ipHash: null, ua: null, revokedAt: null, revokeReason: null };
    expect(R.judge(row, member.id, Date.now())).toEqual({ ok: false, reason: "user_mismatch" });
  });
});

describe("admin re-auth", () => {
  it("a fresh admin session passes and records admin activity", async () => {
    const row = await S.startUserSession(admin, true);
    expect((await S.requireAdmin()).userId).toBe(admin.id);
    const [r] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, row.id));
    expect(r!.adminSeenAt).not.toBeNull();
  });

  it("30 minutes without admin activity → re-auth (the member session itself still works)", async () => {
    const row = await S.startUserSession(admin, true);
    await age(row.id, { created: 60 * MIN, seen: MIN, admin: 31 * MIN });
    await expect(S.requireAdmin()).rejects.toBeInstanceOf(S.AdminReauthError);
    expect((await S.requireUser()).userId).toBe(admin.id);
  });

  it("admin session older than 12 hours → re-auth", async () => {
    const row = await S.startUserSession(admin, true);
    await age(row.id, { created: 12 * 60 * MIN + MIN, seen: MIN, admin: MIN });
    await expect(S.requireAdmin()).rejects.toBeInstanceOf(S.AdminReauthError);
  });

  it("a member is never an admin (404)", async () => {
    await S.startUserSession(member, false);
    await expect(S.requireAdmin()).rejects.toMatchObject({ status: 404 });
  });
});

describe("sign-out route", () => {
  const post = async (qs: string, headers: Record<string, string>) => {
    const { POST } = await import("@/app/api/auth/logout/route");
    return POST(new Request(`http://localhost:3000/api/auth/logout${qs}`, { method: "POST", headers }));
  };

  it("refuses a POST from another site (and one with no Origin or Referer)", async () => {
    const row = await S.startUserSession(member, false);
    expect((await post("", { origin: "https://evil.example" })).status).toBe(403);
    expect((await post("", {})).status).toBe(403);
    R.clearSessionCache();
    expect((await S.getSession()).sid).toBe(row.id);
  });

  it("revokes the record, clears the cookie and 302s to /", async () => {
    const row = await S.startUserSession(member, false);
    const r = await post("", { origin: "http://localhost:3000" });
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe("http://localhost:3000/");
    const [rec] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, row.id));
    expect(rec!.revokeReason).toBe("sign_out");
    expect(jar.has("fs_session")).toBe(false);
  });

  it("?everywhere=1 revokes the user's other sessions too", async () => {
    const other = await R.createSession(member.id);
    await S.startUserSession(member, false);
    await post("?everywhere=1", { referer: "http://localhost:3000/app/x/settings" });
    const [rec] = await (await adminDb()).select().from(sessions).where(eq(sessions.id, other.id));
    expect(rec!.revokedAt).not.toBeNull();
  });
});

describe("cookie names and flags", () => {
  it("Secure and __Host- prefixed everywhere except plain-http localhost", () => {
    expect(S.secureCookies("http://localhost:3000")).toBe(false);
    expect(S.secureCookies("http://127.0.0.1:3000")).toBe(false);
    expect(S.secureCookies("https://flowstack-xi-ten.vercel.app")).toBe(true);
    expect(S.secureCookies("http://localhost.evil.com")).toBe(true);
    expect(S.cookieName("fs_session", "https://flowstack.example")).toBe("__Host-fs_session");
    expect(S.cookieName("fs_oauth", "https://flowstack.example")).toBe("__Host-fs_oauth");
    expect(S.cookieName("fs_session", "http://localhost:3000")).toBe("fs_session");
  });
});
