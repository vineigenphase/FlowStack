/** SECURITY-BUILD §6: the "Download my data" and "Delete my account and data" routes (who may, CSRF, the typed word). */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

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
process.env.APP_URL = "http://localhost:3000";
process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 9).toString("base64");

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const S = await import("@/lib/auth/session");

let close: () => Promise<void>;
let member: { id: string; email: string };
let advisor: { id: string; email: string };
let org: string;
const ORIGIN = { origin: "http://localhost:3000" };

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  const [m] = await db.insert(T.users).values({ email: "m@example.test" }).returning();
  const [a] = await db.insert(T.users).values({ email: "adv@example.test" }).returning();
  member = { id: m!.id, email: m!.email };
  advisor = { id: a!.id, email: a!.email };
  const [o] = await db.insert(T.orgs).values({ name: "Client Ltd" }).returning();
  org = o!.id;
  await db.insert(T.orgMembers).values({ orgId: org, userId: member.id });
  // The advisor's practice looks after this business, so they can open it, but it isn't theirs to export.
  const [f] = await db.insert(T.firms).values({ name: "Adv & Co" }).returning();
  await db.insert(T.firmMembers).values({ firmId: f!.id, userId: advisor.id, role: "owner" });
  await db.insert(T.firmOrgs).values({ firmId: f!.id, orgId: org });
});
afterAll(() => close());

const exportAs = async () => {
  const { GET } = await import("@/app/api/orgs/[org]/export/route");
  return GET(new Request(`http://localhost:3000/api/orgs/${org}/export`), { params: Promise.resolve({ org }) });
};
const del = async (form: Record<string, string>, headers: Record<string, string> = ORIGIN) => {
  const { POST } = await import("@/app/api/me/delete/route");
  return POST(new Request("http://localhost:3000/api/me/delete", { method: "POST", headers, body: new URLSearchParams(form) }));
};

describe("GET /api/orgs/:org/export", () => {
  it("gives a member a JSON download, and audits it", async () => {
    await S.startUserSession(member, false);
    const r = await exportAs();
    expect(r.status).toBe(200);
    expect(r.headers.get("content-disposition")).toMatch(/^attachment; filename="flowstack-export-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect((await r.json()).business.name).toBe("Client Ltd");
    const rows = await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, "privacy.data_exported"));
    expect(rows).toHaveLength(1);
  });

  it("refuses a practice that looks after the business (403) and anyone signed out (401)", async () => {
    await S.startUserSession(advisor, false);
    expect((await exportAs()).status).toBe(403);
    await S.endSession();
    expect((await exportAs()).status).toBe(401);
  });
});

describe("POST /api/me/delete", () => {
  it("refuses a POST from another site", async () => {
    await S.startUserSession(member, false);
    expect((await del({ confirm: "DELETE", org }, { origin: "https://evil.example" })).status).toBe(403);
    expect(await (await adminDb()).select().from(T.users).where(eq(T.users.id, member.id))).toHaveLength(1);
  });

  it("without the typed word, sends you back to Settings and deletes nothing", async () => {
    const r = await del({ confirm: "delete", org });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe(`http://localhost:3000/app/${org}/settings?delete=confirm#delete`);
    expect(await (await adminDb()).select().from(T.users).where(eq(T.users.id, member.id))).toHaveLength(1);
  });

  it("an org field that isn't an id can't steer the redirect", async () => {
    const r = await del({ confirm: "nope", org: "//evil.example" });
    expect(r.headers.get("location")).toBe("http://localhost:3000/?delete=confirm#delete");
  });

  it("with the word: deletes the account and the business only they hold, signs out, 303 to /", async () => {
    const r = await del({ confirm: "DELETE", org });
    expect(r.status).toBe(303);
    expect(r.headers.get("location")).toBe("http://localhost:3000/?account=deleted");
    const db = await adminDb();
    expect(await db.select().from(T.users).where(eq(T.users.id, member.id))).toHaveLength(0);
    expect(await db.select().from(T.orgs).where(eq(T.orgs.id, org))).toHaveLength(0);
    expect(jar.has("fs_session")).toBe(false);
    expect((await S.getSession()).userId).toBeUndefined();
  });

  it("signed out: 401", async () => {
    expect((await del({ confirm: "DELETE", org })).status).toBe(401);
  });
});
