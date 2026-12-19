/**
 * SECURITY-BUILD §5.1: the audit log is append-only and hash-chained (migration 0031), and `audit:verify` catches an
 * edited, removed or out-of-order row.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";

process.env.SESSION_SECRET = "s".repeat(40);

const { freshDb } = await import("./helpers/db");
const { adminDb, withOrg } = await import("@/lib/db/client");
const { rowsOf } = await import("@/lib/db/rows");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { audit } = await import("@/lib/audit");
const { verifyAuditChain, rowHash, checkRows } = await import("@/lib/audit/verify");

let close: () => Promise<void>;
let orgId: string;

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
  const [o] = await (await adminDb()).insert(T.orgs).values({ name: "Org" }).returning();
  orgId = o!.id;
});
afterAll(() => close());

/** Drizzle wraps Postgres errors ("Failed query: …"); the database's own message is on `cause`. */
async function pgError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const err = e as { message?: string; cause?: { message?: string } };
    return `${err.message ?? ""} ${err.cause?.message ?? ""}`;
  }
  return "(no error)";
}

/** Owner-only escape hatch to simulate an attacker who edits rows behind the trigger's back. */
async function behindTheTrigger(stmt: ReturnType<typeof sql>) {
  const db = await adminDb();
  await db.execute(sql`alter table audit_log disable trigger audit_log_no_edit`);
  try {
    await db.execute(stmt);
  } finally {
    await db.execute(sql`alter table audit_log enable trigger audit_log_no_edit`);
  }
}

describe("chain", () => {
  beforeEach(async () => {
    // Start each case from an empty log (TRUNCATE is refused, so the trigger has to go for this).
    const db = await adminDb();
    await db.execute(sql`alter table audit_log disable trigger audit_log_no_truncate`);
    await db.execute(sql`truncate audit_log`);
    await db.execute(sql`alter table audit_log enable trigger audit_log_no_truncate`);
  });

  it("links every row to the one before, from genesis", async () => {
    for (let i = 0; i < 5; i++) await audit({ actor: "system", action: `t.${i}`, detail: { n: i, name: "Café ✓" } });
    const rows = await (await adminDb()).select().from(T.auditLog).orderBy(T.auditLog.seq);
    expect(rows.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
    expect(rows[0]!.prevHash).toBe("genesis");
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prevHash).toBe(rows[i - 1]!.hash);
    const r = await verifyAuditChain();
    expect(r).toMatchObject({ ok: true, rows: 5, anchor: "genesis", lastHash: rows[4]!.hash });
  });

  it("concurrent writers still make one chain", async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => audit({ actor: "system", action: `c.${i}` })));
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("the JS hash matches the SQL function", async () => {
    const res = await (await adminDb()).execute(
      sql`select audit_log_row_hash('p', 7, 'a', 'b', '{"z": 1, "a": "é"}'::jsonb, '2026-12-14T01:02:03.456789Z'::timestamptz) as h, '{"z": 1, "a": "é"}'::jsonb::text as t`,
    );
    const [row] = rowsOf<{ h: string; t: string }>(res);
    expect(row!.h).toBe(rowHash("p", 7, "a", "b", row!.t, "2026-12-14T01:02:03.456789Z"));
  });

  it("refuses UPDATE, recent DELETE and TRUNCATE", async () => {
    await audit({ actor: "system", action: "x" });
    const db = await adminDb();
    expect(await pgError(db.execute(sql`update audit_log set action = 'y'`))).toMatch(/append-only/);
    expect(await pgError(db.execute(sql`delete from audit_log`))).toMatch(/13 months/);
    expect(await pgError(db.execute(sql`truncate audit_log`))).toMatch(/truncated/);
  });

  it("allows deleting rows past 13 months, and verify accepts the new anchor", async () => {
    for (let i = 0; i < 3; i++) await audit({ actor: "system", action: `old.${i}` });
    // Make row 1 look 14 months old. Its hash covers `at`, so the chain shows the edit until the row is deleted.
    await behindTheTrigger(sql`update audit_log set at = now() - interval '14 months' where seq = 1`);
    const before = await verifyAuditChain();
    expect(before.breaks).toEqual([expect.objectContaining({ seq: 1, problem: "hash" })]);
    await (await adminDb()).execute(sql`delete from audit_log where seq = 1`);
    const after = await verifyAuditChain();
    expect(after.ok).toBe(true);
    expect(after.anchor).not.toBe("genesis");
  });

  it("catches an edited row", async () => {
    for (let i = 0; i < 3; i++) await audit({ actor: "system", action: `e.${i}` });
    await behindTheTrigger(sql`update audit_log set target = '{"outcome":"success"}'::jsonb where seq = 2`);
    const r = await verifyAuditChain();
    expect(r.ok).toBe(false);
    expect(r.breaks).toContainEqual(expect.objectContaining({ seq: 2, problem: "hash" }));
  });

  it("catches a removed row in the middle", async () => {
    for (let i = 0; i < 3; i++) await audit({ actor: "system", action: `d.${i}` });
    await behindTheTrigger(sql`delete from audit_log where seq = 2`);
    const r = await verifyAuditChain();
    expect(r.breaks).toContainEqual(expect.objectContaining({ seq: 3, problem: "gap" }));
  });

  it("the app role can add rows but not read, change or delete them", async () => {
    await withOrg(orgId, async (tx) => {
      await tx.insert(T.auditLog).values({ actor: "u", action: "app.write", target: {} });
    });
    expect(await pgError(withOrg(orgId, (tx) => tx.select().from(T.auditLog)))).toMatch(/permission denied/);
    expect(await pgError(withOrg(orgId, (tx) => tx.execute(sql`delete from audit_log`)))).toMatch(/permission denied/);
    expect(await pgError(withOrg(orgId, (tx) => tx.execute(sql`update audit_log set action = 'z'`)))).toMatch(/permission denied/);
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});

describe("checkRows", () => {
  const mk = (seq: number, prev: string, action = "a") => {
    const at = "2026-12-14T00:00:00.000000Z";
    return { id: seq, seq, prev_hash: prev, hash: rowHash(prev, seq, "s", action, "{}", at), actor: "s", action, target: "{}", at };
  };
  it("flags a row whose link doesn't match the one before", () => {
    const a = mk(1, "genesis");
    const b = mk(2, "not-a's-hash");
    expect(checkRows([a, b]).breaks).toEqual([{ seq: 2, id: 2, problem: "link" }]);
  });
  it("flags unchained rows", () => {
    expect(checkRows([{ ...mk(1, "genesis"), seq: null, hash: null, prev_hash: null }]).breaks[0]!.problem).toBe("unchained");
  });
});
