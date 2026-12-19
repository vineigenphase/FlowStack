/** SECURITY-BUILD §6: "Download my data" (exportOrgData) and "Delete my account and data" (deleteAccount). */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type Stripe from "stripe";

process.env.SESSION_SECRET = "s".repeat(40);
process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.XERO_CLIENT_ID = "cid";
process.env.XERO_CLIENT_SECRET = "csecret";

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { seal } = await import("@/lib/crypto");
const { createSession } = await import("@/lib/auth/sessions");
const P = await import("@/lib/privacy");

let close: () => Promise<void>;
let a: string; // the person deleting their account
let b: string; // someone who shares one business and one practice with them
let soloOrg: string;
let sharedOrg: string;
let soloFirm: string;
let sharedFirm: string;
const xeroCalls: string[] = [];
const fakeXero = (async (url: string, init: RequestInit) => {
  xeroCalls.push(`${init.method} ${url}`);
  return new Response(null, { status: 200 });
}) as unknown as typeof fetch;
const cancelled: string[] = [];
const fakeStripe = { subscriptions: { cancel: async (id: string) => void cancelled.push(id) } } as unknown as Stripe;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  const [ua] = await db.insert(T.users).values({ email: "a@example.test", xeroUserId: "xu-a" }).returning();
  const [ub] = await db.insert(T.users).values({ email: "b@example.test", xeroUserId: "xu-b" }).returning();
  a = ua!.id;
  b = ub!.id;

  const [o1] = await db.insert(T.orgs).values({ name: "Solo Ltd", industry: "saas", askAi: true }).returning();
  const [o2] = await db.insert(T.orgs).values({ name: "Shared Ltd" }).returning();
  soloOrg = o1!.id;
  sharedOrg = o2!.id;
  await db.insert(T.orgMembers).values([
    { orgId: soloOrg, userId: a },
    { orgId: sharedOrg, userId: a },
    { orgId: sharedOrg, userId: b, role: "member" },
  ]);
  for (const [orgId, n] of [[soloOrg, 1], [sharedOrg, 2]] as const) {
    await db.insert(T.xeroConnections).values({
      orgId,
      tenantId: `t-${n}`,
      connectionId: `xc-${n}`,
      grantKey: `g-${n}`,
      encAccess: await seal(`at-${n}`),
      encRefresh: await seal(`rt-${n}`),
      expiresAt: new Date(Date.now() + 3_600_000),
      status: "active",
    });
  }
  await db.insert(T.subscriptions).values({ orgId: soloOrg, stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", plan: "pro", status: "active" });
  await db.insert(T.orgEssentials).values({ orgId: sharedOrg, key: "payroll", covered: true });
  await db.insert(T.lineOverrides).values([
    { orgId: soloOrg, lineKey: "pl:wages", ruleId: "r1", userId: a },
    { orgId: sharedOrg, lineKey: "pl:wages", ruleId: "r1", userId: a },
  ]);
  await db.insert(T.quoteRequests).values({ orgId: sharedOrg, appIds: ["x"], situation: {} as never, replyTo: "a@example.test", createdBy: a });

  const [f1] = await db.insert(T.firms).values({ name: "Solo & Co" }).returning();
  const [f2] = await db.insert(T.firms).values({ name: "Shared & Co" }).returning();
  soloFirm = f1!.id;
  sharedFirm = f2!.id;
  await db.insert(T.firmMembers).values([
    { firmId: soloFirm, userId: a, role: "owner" },
    { firmId: sharedFirm, userId: a, role: "owner" },
    { firmId: sharedFirm, userId: b },
  ]);
  await db.insert(T.waitlist).values({ email: "a@example.test", name: "A", company: "Solo Ltd", role: "FD", industry: "saas", consentAt: new Date() });
  await db.insert(T.rewardLedger).values({ userId: a, reviewsCounted: 3, monthsGranted: 1 });
  await createSession(a);
  await createSession(b);
});
afterAll(() => close());

describe("exportOrgData", () => {
  it("returns the business's settings, members and answers, and says what it leaves out", async () => {
    const x = await P.exportOrgData(soloOrg, new Date("2026-12-14T10:00:00Z"));
    expect(x).toMatchObject({ format: "flowstack-export", version: 1, exportedAt: "2026-12-14T10:00:00.000Z" });
    expect(x!.business.name).toBe("Solo Ltd");
    expect(x!.settings).toMatchObject({ industry: "saas", askAi: true });
    expect(x!.members).toEqual([{ email: "a@example.test", role: "owner" }]);
    expect(x!.lineOverrides).toHaveLength(1);
    expect(x!.subscription).toMatchObject({ plan: "pro", status: "active" });
    expect(x!.xeroConnections).toEqual([expect.objectContaining({ tenantId: "t-1", status: "active" })]);
    expect(x!.notIncluded.length).toBeGreaterThan(0);
  });

  it("never includes tokens or another business's rows", async () => {
    const text = JSON.stringify(await P.exportOrgData(soloOrg));
    expect(text).not.toMatch(/encAccess|encRefresh|stripeCustomerId|grantKey/);
    expect(text).not.toContain("Shared Ltd");
    expect(text).not.toContain(sharedOrg);
  });

  it("returns null for an unknown business", async () => {
    expect(await P.exportOrgData(crypto.randomUUID())).toBeNull();
  });
});

describe("deleteAccount", () => {
  it("returns null for an unknown user", async () => {
    expect(await P.deleteAccount(crypto.randomUUID())).toBeNull();
  });

  it("deletes the businesses and practices only they hold, and leaves shared ones", async () => {
    const r = await P.deleteAccount(a, { fetchImpl: fakeXero, stripe: fakeStripe });
    expect(r).toEqual({ orgsDeleted: 1, orgsLeft: 1, firmsDeleted: 1, firmsLeft: 1, stripeCancelled: 1, stripeFailed: 0 });
    const db = await adminDb();
    expect(await db.select().from(T.orgs).where(eq(T.orgs.id, soloOrg))).toHaveLength(0);
    expect(await db.select().from(T.orgs).where(eq(T.orgs.id, sharedOrg))).toHaveLength(1);
    expect(await db.select().from(T.firms).where(eq(T.firms.id, soloFirm))).toHaveLength(0);
    expect(await db.select().from(T.firms).where(eq(T.firms.id, sharedFirm))).toHaveLength(1);
    // The solo business's tokens went with it; the shared one is still connected for the other member.
    expect(await db.select().from(T.xeroConnections).where(eq(T.xeroConnections.orgId, soloOrg))).toHaveLength(0);
    const [shared] = await db.select().from(T.xeroConnections).where(eq(T.xeroConnections.orgId, sharedOrg));
    expect(shared!.status).toBe("active");
  });

  it("revoked Xero access and cancelled Stripe for the deleted business only", () => {
    expect(xeroCalls).toEqual(expect.arrayContaining(["DELETE https://api.xero.com/connections/xc-1"]));
    expect(xeroCalls.some((c) => c.includes("xc-2"))).toBe(false);
    expect(cancelled).toEqual(["sub_1"]);
  });

  it("removes the person: user row, sessions, memberships, waitlist and reward rows", async () => {
    const db = await adminDb();
    expect(await db.select().from(T.users).where(eq(T.users.id, a))).toHaveLength(0);
    expect(await db.select().from(T.sessions).where(eq(T.sessions.userId, a))).toHaveLength(0);
    expect(await db.select().from(T.sessions).where(eq(T.sessions.userId, b))).toHaveLength(1);
    expect(await db.select().from(T.orgMembers).where(eq(T.orgMembers.userId, a))).toHaveLength(0);
    expect(await db.select().from(T.firmMembers).where(eq(T.firmMembers.userId, a))).toHaveLength(0);
    expect(await db.select().from(T.waitlist)).toHaveLength(0);
    expect(await db.select().from(T.rewardLedger)).toHaveLength(0);
  });

  it("keeps what they wrote in the shared business, without their id or email", async () => {
    const db = await adminDb();
    const [o] = await db.select().from(T.lineOverrides).where(eq(T.lineOverrides.orgId, sharedOrg));
    expect(o!.userId).toBeNull();
    const [q] = await db.select().from(T.quoteRequests).where(eq(T.quoteRequests.orgId, sharedOrg));
    expect(q).toMatchObject({ createdBy: null, replyTo: "" });
    expect(await db.select().from(T.orgEssentials).where(eq(T.orgEssentials.orgId, sharedOrg))).toHaveLength(1);
  });

  it("is audit-logged, with counts and no email", async () => {
    const db = await adminDb();
    const [row] = await db.select().from(T.auditLog).where(eq(T.auditLog.action, "account.deleted"));
    expect(row).toMatchObject({ actor: a, target: { orgs_deleted: 1, firms_deleted: 1, stripe_cancelled: 1, source: "settings" } });
    expect(JSON.stringify(row!.target)).not.toContain("@");
    const gone = await db.select().from(T.auditLog).where(eq(T.auditLog.action, "org.data_deleted"));
    expect(gone.map((g) => (g.target as { org_id?: string }).org_id)).toEqual([soloOrg]);
  });
});
