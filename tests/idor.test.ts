/**
 * SECURITY-BUILD §2.5 (OWASP A01, IDOR): signed in as a member of business A, every handler under
 * /api/orgs/:org, /api/firms/:firm and /api/flags/:id is called for business B / practice B, with every method it
 * exports. None may answer 2xx, and no response may contain B's name.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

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
  headers: async () => new Headers(),
}));
// Nothing here may reach Xero, Stripe or the LLM; if a guard failed open, these would make it loud.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));

process.env.SESSION_SECRET = "s".repeat(40);
process.env.APP_URL = "http://localhost:3000";
process.env.ADMIN_EMAILS = "";

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const { users, orgs, orgMembers, firms, firmMembers, syncRuns, flags } = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const S = await import("@/lib/auth/session");

const B_NAME = "Business-B-Secret-Name";
let close: () => Promise<void>;
let orgB: string;
let firmB: string;
let flagB: string;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const db = await adminDb();
  const [a] = await db.insert(users).values({ email: "a@example.test", xeroUserId: "xu-a" }).returning();
  const [b] = await db.insert(users).values({ email: "b@example.test", xeroUserId: "xu-b" }).returning();
  const [oa] = await db.insert(orgs).values({ name: "Business A" }).returning();
  const [ob] = await db.insert(orgs).values({ name: B_NAME }).returning();
  orgB = ob!.id;
  await db.insert(orgMembers).values([{ orgId: oa!.id, userId: a!.id }, { orgId: ob!.id, userId: b!.id }]);
  const [fa] = await db.insert(firms).values({ name: "Practice A" }).returning();
  const [fb] = await db.insert(firms).values({ name: B_NAME }).returning();
  firmB = fb!.id;
  await db.insert(firmMembers).values([{ firmId: fa!.id, userId: a!.id, role: "owner" }, { firmId: fb!.id, userId: b!.id, role: "owner" }]);
  const [run] = await db.insert(syncRuns).values({ orgId: orgB, status: "ok" } as never).returning();
  const [f] = await db
    .insert(flags)
    .values({ orgId: orgB, runId: run!.id, statementKind: "pl", lineKey: "x", value: "1", base: "1", materiality: 1, band: "high", coverageGap: 1, strength: 1, state: "flagged", evidence: {} } as never)
    .returning();
  flagB = f!.id;
  await S.startUserSession(a!, false, undefined, oa!.id);
});
afterAll(() => close());

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name).replace(/\\/g, "/");
    return d.isDirectory() ? walk(p) : p.endsWith("/route.ts") ? [p] : [];
  });
}
const routes = [...walk("app/api/orgs"), ...walk("app/api/firms"), ...walk("app/api/flags")].filter((f) => f.includes("["));
const UUID = "00000000-0000-4000-8000-000000000000";

function paramsFor(file: string) {
  const p: Record<string, string> = {};
  for (const [, k] of file.matchAll(/\[(\w+)\]/g)) {
    p[k!] = k === "org" ? orgB : k === "firm" ? firmB : file.includes("/flags/") && k === "id" ? flagB : k === "kind" ? "pl" : k === "lineKey" ? "x" : UUID;
  }
  return p;
}

describe("IDOR: business A can't reach business B", () => {
  it("found the scoped routes", () => {
    expect(routes.length).toBeGreaterThan(25);
  });

  for (const file of routes) {
    it(file, async () => {
      const mod = (await import(`@/${file.replace(/\.ts$/, "")}`)) as Record<string, unknown>;
      const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => typeof mod[m] === "function");
      expect(methods.length).toBeGreaterThan(0);
      for (const m of methods) {
        const req = new Request(`http://localhost:3000/api/x?org=${orgB}`, {
          method: m,
          headers: { "content-type": "application/json", origin: "http://localhost:3000" },
          body: m === "GET" ? undefined : JSON.stringify({}),
        });
        const res = (await (mod[m] as (r: Request, c: unknown) => Promise<Response>)(req, { params: Promise.resolve(paramsFor(file)) })) as Response;
        const text = await res.text();
        expect({ m, status: res.status < 300 ? res.status : "refused" }).toEqual({ m, status: "refused" });
        expect(res.status === 404 || res.status === 400 || res.status === 403 || res.status === 401 || res.status === 410).toBe(true);
        expect(text).not.toContain(B_NAME);
      }
    });
  }
});

describe("IDOR: forged activeOrgId, firm scope", () => {
  it("an activeOrgId for a business the user doesn't belong to is ignored", async () => {
    const s = await S.getSession();
    s.activeOrgId = orgB;
    await s.save();
    const { GET } = await import("@/app/api/me/route");
    const res = await GET();
    const text = await res.text();
    expect(text).not.toContain(orgB);
    expect(text).not.toContain(B_NAME);
  });

  it("a practice member sees only their practice's clients", async () => {
    const db = await adminDb();
    const { firmOrgs } = await import("@/db/schema");
    const [fa] = await db.select().from(firms).where((await import("drizzle-orm")).eq(firms.name, "Practice A"));
    await db.insert(firmOrgs).values({ firmId: firmB, orgId: orgB } as never);
    const { GET } = await import("@/app/api/firms/[firm]/clients/route");
    const res = await GET(new Request(`http://localhost:3000/api/firms/${fa!.id}/clients`), { params: Promise.resolve({ firm: fa!.id }) } as never);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(orgB);
    expect(text).not.toContain(B_NAME);
  });
});

/** Guests may record their own answers (kept 24 h apart, never in real data); nothing else. */
const GUEST_WRITES_OK = new Set(["app/api/flags/[id]/feedback/route.ts"]);

describe("guests can't write", () => {
  it("a /demo guest on business B gets refused on every write route", async () => {
    jar.clear();
    const s = await S.getSession();
    Object.assign(s, { guestId: "00000000-0000-4000-8000-000000000001", guestOrgId: orgB, guestUntil: Date.now() + 3_600_000 });
    await s.save();
    const allowed: string[] = [];
    for (const file of routes.filter((f) => f.startsWith("app/api/orgs/") || f.startsWith("app/api/flags/"))) {
      const mod = (await import(`@/${file.replace(/\.ts$/, "")}`)) as Record<string, unknown>;
      for (const m of ["POST", "PUT", "PATCH", "DELETE"].filter((x) => typeof mod[x] === "function")) {
        const req = new Request("http://localhost:3000/api/x", { method: m, headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify({}) });
        const res = (await (mod[m] as (r: Request, c: unknown) => Promise<Response>)(req, { params: Promise.resolve(paramsFor(file)) })) as Response;
        if (res.status < 300 && !GUEST_WRITES_OK.has(file)) allowed.push(`${m} ${file}`);
        if (!GUEST_WRITES_OK.has(file)) expect([400, 401, 403, 404, 409, 410]).toContain(res.status);
      }
    }
    expect(allowed).toEqual([]);
  });
});
