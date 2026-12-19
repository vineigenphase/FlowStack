/** SECURITY-BUILD §5.1: the events added in Phase 5, and the /admin/audit view's filters and privacy. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { desc, eq } from "drizzle-orm";

process.env.SESSION_SECRET = "s".repeat(40);
process.env.IP_HASH_SALT = "salt-for-tests-only-000000000000";

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { audit } = await import("@/lib/audit");
const { auditView } = await import("@/lib/audit/view");
const { disconnectOrg } = await import("@/lib/auth/connect");
const { saveSettings } = await import("@/lib/orgs/settings");
const { createSession, checkSession, revokeAllForUser, limits } = await import("@/lib/auth/sessions");

let close: () => Promise<void>;
let userId: string;
let orgId: string;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  const [u] = await db.insert(T.users).values({ email: "fd@example.test", xeroUserId: "xu-1" }).returning();
  userId = u!.id;
  const [o] = await db.insert(T.orgs).values({ name: "Org" }).returning();
  orgId = o!.id;
  await db.insert(T.orgMembers).values({ orgId, userId });
});
afterAll(() => close());

const last = async (action: string) =>
  (await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, action)).orderBy(desc(T.auditLog.seq)).limit(1))[0];

describe("events", () => {
  it("xero.disconnected, with who did it and whether Xero-side cleanup worked", async () => {
    await (await adminDb()).insert(T.xeroConnections).values({ orgId, tenantId: "t-1", grantKey: "g-1", status: "active" });
    await disconnectOrg(orgId, { actor: userId, fetchImpl: (() => Promise.reject(new Error("offline"))) as unknown as typeof fetch });
    expect((await last("xero.disconnected"))!).toMatchObject({ actor: userId, target: { org_id: orgId, outcome: "success", xero_cleanup: false } });
  });

  it("org.settings_changed lists the keys, never the values", async () => {
    await saveSettings(orgId, userId, { industry: "saas", markets: ["UK", "US"] });
    const row = await last("org.settings_changed");
    expect(row!.target).toMatchObject({ org_id: orgId, keys: ["industry", "markets"] });
    expect(JSON.stringify(row!.target)).not.toMatch(/saas|"US"/);
  });

  it("auth.session_expired once when a session goes idle", async () => {
    const s = await createSession(userId);
    const later = Date.now() + limits().idleMs + 60_000;
    await checkSession(s.id, userId, later);
    await checkSession(s.id, userId, later + 120_000);
    const rows = (await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, "auth.session_expired")));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.target).toMatchObject({ reason: "idle" });
  });

  it("auth.sessions_revoked with the count", async () => {
    await createSession(userId);
    await createSession(userId);
    const n = await revokeAllForUser(userId, "sign_out_everywhere");
    expect((await last("auth.sessions_revoked"))!.target).toMatchObject({ count: n, reason: "sign_out_everywhere" });
  });
});

describe("auditView", () => {
  it("shows the email for a user or admin actor, and hides IP hash and browser", async () => {
    const req = new Request("https://x.test/", { headers: { "x-forwarded-for": "203.0.113.9", "user-agent": "Mozilla/5.0 Chrome/140" } });
    await audit({ actor: `admin:${userId}`, action: "view.test", outcome: "success", orgId, req, detail: { n: 1 } });
    const { rows } = await auditView({ action: "view." });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorEmail: "fd@example.test", outcome: "success", orgId, detail: { n: 1 } });
    expect(rows[0]!.detail).not.toHaveProperty("ip_hash");
    expect(rows[0]!.detail).not.toHaveProperty("ua");
  });

  it("filters by email, business, outcome and date, and pages", async () => {
    for (let i = 0; i < 3; i++) await audit({ actor: "system", action: "page.test", outcome: "failure", orgId });
    expect((await auditView({ actor: "FD@example.test" })).rows.every((r) => r.actorEmail === "fd@example.test")).toBe(true);
    expect((await auditView({ actor: "nobody@example.test" })).rows).toEqual([]);
    expect((await auditView({ action: "page.", outcome: "failure", org: orgId })).rows).toHaveLength(3);
    expect((await auditView({ action: "page.", outcome: "success" })).rows).toHaveLength(0);
    expect((await auditView({ action: "page.", from: "2000-01-01", to: "2000-01-02" })).rows).toHaveLength(0);
    // "%" and "_" in the filter are literal, not wildcards.
    expect((await auditView({ action: "%" })).rows).toHaveLength(0);
    const all = (await auditView({ action: "page." })).rows;
    const older = (await auditView({ action: "page.", before: all[0]!.seq })).rows;
    expect(older.map((r) => r.seq)).toEqual(all.slice(1).map((r) => r.seq));
  });
});
