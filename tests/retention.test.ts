/**
 * SECURITY-BUILD §3 retention: a business disconnected here is deleted at the next nightly run (within 24 h), with
 * everything held for it; one dropped by Xero after 30 days; reconnecting cancels it; sample businesses never go.
 * Supplier spend 24 months, sessions 90 days after they end, closed queue items 24 months.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";

process.env.SESSION_SECRET = "s".repeat(40);

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const R = await import("@/lib/retention");
const { disconnectOrg } = await import("@/lib/auth/connect");

let close: () => Promise<void>;
let userId: string;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const [u] = await (await adminDb()).insert(T.users).values({ email: "owner@example.test", xeroUserId: "xu-o" }).returning();
  userId = u!.id;
});
afterAll(() => close());

let tenant = 0;
/** A business with a connection and some data hanging off it. */
async function business(opts: { sample?: boolean; status?: "active" | "revoked" | "error"; stoppedAt?: Date | null; updatedAt?: Date } = {}) {
  const db = await adminDb();
  const [o] = await db.insert(T.orgs).values({ name: "Org", sample: opts.sample ?? false }).returning();
  await db.insert(T.orgMembers).values({ orgId: o!.id, userId });
  await db.insert(T.xeroConnections).values({
    orgId: o!.id,
    tenantId: `t-${++tenant}`,
    grantKey: `g-${tenant}`,
    status: opts.status ?? "active",
    disconnectedAt: opts.stoppedAt ?? null,
    ...(opts.updatedAt ? { updatedAt: opts.updatedAt } : {}),
  });
  await db.insert(T.supplierSpend).values({ orgId: o!.id, contactId: crypto.randomUUID(), contactName: "Dext", nameNorm: "dext", month: "2026-11-01", amount: "120.00", source: "bill" } as never);
  await db.insert(T.reviewQueue).values({ kind: "account_mapping", orgId: o!.id, ref: {}, refHash: crypto.randomUUID(), reason: "x" } as never);
  return o!.id;
}

const exists = async (orgId: string) => (await (await adminDb()).select().from(T.orgs).where(eq(T.orgs.id, orgId))).length === 1;
const rowsFor = async (orgId: string) => {
  const db = await adminDb();
  const n = async (t: typeof T.supplierSpend | typeof T.reviewQueue | typeof T.xeroConnections | typeof T.orgMembers) => (await db.select().from(t as never).where(eq((t as typeof T.supplierSpend).orgId, orgId))).length;
  return { spend: await n(T.supplierSpend), queue: await n(T.reviewQueue), conns: await n(T.xeroConnections), members: await n(T.orgMembers) };
};

describe("deleting disconnected businesses", () => {
  it("a business disconnected through FlowStack goes at the next nightly run, with all its data, and leaves an audit row", async () => {
    const now = new Date();
    const org = await business();
    expect(await disconnectOrg(org, { fetchImpl: (async () => new Response(null, { status: 204 })) as typeof fetch })).toEqual({ disconnected: true });
    const [c] = await (await adminDb()).select().from(T.xeroConnections).where(eq(T.xeroConnections.orgId, org));
    expect(c!.status).toBe("revoked");
    expect(c!.disconnectedAt).toBeInstanceOf(Date);

    expect(await R.purgeDisconnectedOrgs(new Date(now.getTime() + HOUR))).toBeGreaterThanOrEqual(1);
    expect(await exists(org)).toBe(false);
    expect(await rowsFor(org)).toEqual({ spend: 0, queue: 0, conns: 0, members: 0 });

    const audits = await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, "org.data_deleted"));
    const mine = audits.filter((a) => (a.target as { org_id?: string }).org_id === org);
    expect(mine).toHaveLength(1);
    expect(JSON.stringify(mine[0]!.target)).not.toMatch(/Org"/);
  });

  it("the nightly job meets 'within 24 hours' (no grace beyond the next run)", () => {
    expect(R.DELETE_AFTER_REVOKE_MS).toBe(0);
  });

  it("a business Xero dropped (invalid_grant) is kept 30 days, then deleted", async () => {
    const now = new Date("2026-12-11T02:17:00Z");
    const recent = await business({ status: "error", stoppedAt: new Date(now.getTime() - 29 * DAY) });
    const old = await business({ status: "error", stoppedAt: new Date(now.getTime() - 31 * DAY) });
    await R.purgeDisconnectedOrgs(now);
    expect(await exists(recent)).toBe(true);
    expect(await exists(old)).toBe(false);
  });

  it("active businesses, sample businesses and reconnected businesses are kept", async () => {
    const now = new Date("2026-12-11T02:17:00Z");
    const active = await business();
    const sample = await business({ sample: true, status: "revoked", stoppedAt: new Date(now.getTime() - 10 * DAY) });
    // Two connections: one revoked long ago, one still active (reconnected) → kept.
    const both = await business({ status: "revoked", stoppedAt: new Date(now.getTime() - 10 * DAY) });
    await (await adminDb()).insert(T.xeroConnections).values({ orgId: both, tenantId: `t-${++tenant}`, grantKey: "g-x", status: "active" });
    await R.purgeDisconnectedOrgs(now);
    for (const id of [active, sample, both]) expect(await exists(id)).toBe(true);
  });

  it("revoked rows from before the disconnected_at column fall back to updated_at", async () => {
    const now = new Date("2026-12-11T02:17:00Z");
    const legacy = await business({ status: "revoked", stoppedAt: null, updatedAt: new Date(now.getTime() - 3 * DAY) });
    await R.purgeDisconnectedOrgs(now);
    expect(await exists(legacy)).toBe(false);
  });

  it("reconnecting clears disconnected_at", async () => {
    const src = (await import("node:fs")).readFileSync("lib/auth/connect.ts", "utf8");
    expect(src).toMatch(/status: "active", lastError: null, disconnectedAt: null/);
    expect((await import("node:fs")).readFileSync("lib/xero/tokens.ts", "utf8")).toMatch(/status: "error"[^\n]*disconnectedAt: new Date\(\)/);
  });

  it("runs in the nightly cron", async () => {
    expect((await import("node:fs")).readFileSync("app/api/cron/nightly/route.ts", "utf8")).toMatch(/await runRetention\(\)/);
  });
});

describe("age-based retention", () => {
  it("supplier spend older than 24 months goes; newer stays", async () => {
    const db = await adminDb();
    const org = await business();
    await db.insert(T.supplierSpend).values([
      { orgId: org, contactId: crypto.randomUUID(), contactName: "Old", nameNorm: "old", month: "2024-11-01", amount: "1.00", source: "bill" },
      { orgId: org, contactId: crypto.randomUUID(), contactName: "Edge", nameNorm: "edge", month: "2024-12-01", amount: "1.00", source: "bill" },
    ] as never);
    await R.purgeOldSupplierSpend(new Date("2026-12-11T02:17:00Z"));
    const names = (await db.select().from(T.supplierSpend).where(eq(T.supplierSpend.orgId, org))).map((r) => r.nameNorm).sort();
    expect(names).toEqual(["dext", "edge"]);
  });

  it("sessions go 90 days after they ended (revoked, idle or absolute); live ones stay", async () => {
    const db = await adminDb();
    const now = new Date("2026-12-11T02:17:00Z");
    const ago = (d: number) => new Date(now.getTime() - d * DAY);
    const [live, revokedOld, revokedNew, idleOld] = await db
      .insert(T.sessions)
      .values([
        { userId, createdAt: ago(1), lastSeenAt: ago(0) },
        { userId, createdAt: ago(100), lastSeenAt: ago(100), revokedAt: ago(95), revokeReason: "sign_out" },
        { userId, createdAt: ago(30), lastSeenAt: ago(30), revokedAt: ago(20), revokeReason: "sign_out" },
        { userId, createdAt: ago(99), lastSeenAt: ago(98) },
      ] as never)
      .returning();
    await R.purgeOldSessions(now);
    const left = new Set((await db.select({ id: T.sessions.id }).from(T.sessions)).map((r) => r.id));
    expect(left.has(live!.id)).toBe(true);
    expect(left.has(revokedNew!.id)).toBe(true);
    expect(left.has(revokedOld!.id)).toBe(false);
    expect(left.has(idleOld!.id)).toBe(false);
  });

  it("closed queue items go after 24 months; open ones never", async () => {
    const db = await adminDb();
    const now = new Date("2026-12-11T02:17:00Z");
    const [open, closedOld, closedNew] = await db
      .insert(T.reviewQueue)
      .values([
        { kind: "k", ref: {}, refHash: crypto.randomUUID(), reason: "r", status: "open", createdAt: new Date("2020-01-01") },
        { kind: "k", ref: {}, refHash: crypto.randomUUID(), reason: "r", status: "done", resolvedAt: new Date("2024-10-01") },
        { kind: "k", ref: {}, refHash: crypto.randomUUID(), reason: "r", status: "dismissed", resolvedAt: new Date("2025-06-01") },
      ] as never)
      .returning();
    await R.purgeClosedQueueItems(now);
    const left = new Set((await db.select({ id: T.reviewQueue.id }).from(T.reviewQueue)).map((r) => r.id));
    expect([left.has(open!.id), left.has(closedOld!.id), left.has(closedNew!.id)]).toEqual([true, false, true]);
  });

  it("the audit log isn't purged by retention", () => {
    const src = readFileSync("lib/retention/index.ts", "utf8");
    expect(src).not.toMatch(/delete\(auditLog\)/);
  });
});
