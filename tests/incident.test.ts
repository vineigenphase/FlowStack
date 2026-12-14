/** SECURITY-BUILD §5.4: incident containment revokes everything without triggering the 24 h disconnect deletion. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

process.env.SESSION_SECRET = "s".repeat(40);
process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 5).toString("base64");
process.env.XERO_CLIENT_ID = "cid";
process.env.XERO_CLIENT_SECRET = "csecret";

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { seal } = await import("@/lib/crypto");
const { createSession } = await import("@/lib/auth/sessions");
const I = await import("@/lib/security/incident");
const { orgsDueForDeletion } = await import("@/lib/retention");

let close: () => Promise<void>;
let userId: string;
const revoked: string[] = [];
const fakeXero = (async (_url: string, init: RequestInit) => {
  const token = new URLSearchParams(String(init.body)).get("token")!;
  if (token === "rt-broken") throw new Error("network");
  revoked.push(token);
  return new Response(null, { status: 200 });
}) as unknown as typeof fetch;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  const [u] = await db.insert(T.users).values({ email: "a@example.test", xeroUserId: "xu-a" }).returning();
  userId = u!.id;
  // Two businesses on one grant (one refresh token), one on its own, one whose Xero call fails, one already disconnected.
  const conn = async (grant: string, rt: string, status: "active" | "revoked" = "active") => {
    const [o] = await db.insert(T.orgs).values({ name: grant }).returning();
    await db.insert(T.xeroConnections).values({ orgId: o!.id, tenantId: crypto.randomUUID(), grantKey: grant, encRefresh: status === "active" ? await seal(rt) : null, encAccess: status === "active" ? await seal("at") : null, status });
  };
  await conn("g1", "rt-1");
  await conn("g1", "rt-1");
  await conn("g2", "rt-2");
  await conn("g3", "rt-broken");
  await conn("g4", "rt-4", "revoked");
  await createSession(userId);
  await createSession(userId);
});
afterAll(() => close());

describe("revokeAllXero", () => {
  it("revokes each refresh token once at Xero and deletes every copy, even when Xero fails", async () => {
    const r = await I.revokeAllXero({ fetchImpl: fakeXero, actor: "incident:test" });
    expect(r).toEqual({ connections: 4, grants: 3, revokedAtXero: 2, xeroFailures: 1 });
    expect(revoked.sort()).toEqual(["rt-1", "rt-2"]);
    expect(await I.connectionsWithTokens()).toBe(0);
    const rows = await (await adminDb()).select().from(T.xeroConnections).where(eq(T.xeroConnections.status, "error"));
    expect(rows).toHaveLength(4);
    expect(rows.every((c) => c.encAccess === null && c.encRefresh === null && c.lastError === I.INCIDENT_ERROR)).toBe(true);
  });

  it("doesn't make the nightly job delete the businesses tomorrow (30-day error grace, not 24 h)", async () => {
    // Only g4 is due: that business had disconnected itself before the incident.
    const db = await adminDb();
    const [g4] = await db.select({ orgId: T.xeroConnections.orgId }).from(T.xeroConnections).where(eq(T.xeroConnections.grantKey, "g4"));
    expect(await orgsDueForDeletion(new Date(Date.now() + 2 * 86_400_000))).toEqual([g4!.orgId]);
    // After the 30-day grace, the 4 revoked in the incident are due too, unless they reconnected.
    expect(await orgsDueForDeletion(new Date(Date.now() + 31 * 86_400_000))).toHaveLength(5);
  });

  it("is audit-logged", async () => {
    const [a] = await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, "incident.xero_revoked_all"));
    expect(a).toMatchObject({ actor: "incident:test", target: { connections: 4, xeroFailures: 1 } });
  });
});

describe("revokeAllSessions + newSecrets", () => {
  it("ends every open session", async () => {
    expect(await I.revokeAllSessions("incident:test")).toBe(2);
    expect(await I.revokeAllSessions("incident:test")).toBe(0);
  });
  it("makes a 32-byte token key and a long session secret, different each time", () => {
    const a = I.newSecrets();
    const b = I.newSecrets();
    expect(Buffer.from(a.tokenKey, "base64")).toHaveLength(32);
    expect(a.sessionSecret.length).toBeGreaterThanOrEqual(43);
    expect(a.tokenKey).not.toBe(b.tokenKey);
  });
});
