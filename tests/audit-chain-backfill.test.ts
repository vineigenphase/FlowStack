/**
 * Migration 0031 on a database that already has audit rows (production does): it must chain them in id order, so
 * `audit:verify` passes straight after the migration and new rows link on from the last old one.
 */
import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import { sql } from "drizzle-orm";

process.env.SESSION_SECRET = "s".repeat(40);

const { openDb, setDbForTests } = await import("@/lib/db/client");
const { resetEnv } = await import("@/lib/env");
const { audit } = await import("@/lib/audit");
const { verifyAuditChain } = await import("@/lib/audit/verify");

const journal = JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
const statements = (tag: string) =>
  readFileSync(`db/migrations/${tag}.sql`, "utf8").split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);

resetEnv();
const h = await openDb("memory://");
afterAll(() => h.close());

it("chains rows written before the migration", async () => {
  const run = async (idx: (i: number) => boolean) => {
    for (const e of journal.entries.filter((x) => idx(x.idx))) for (const s of statements(e.tag)) await h.db.execute(sql.raw(s));
  };
  await run((i) => i < 31);
  for (const [i, at] of ["2026-01-01T10:00:00Z", "2026-03-05T12:30:00.123Z", "2026-12-01T00:00:00Z"].entries()) {
    await h.db.execute(sql`insert into audit_log (actor, action, target, at) values ('system', ${`old.${i}`}, ${JSON.stringify({ i, note: "é" })}::jsonb, ${at}::timestamptz)`);
  }
  await run((i) => i === 31);
  setDbForTests(h);

  const before = await verifyAuditChain();
  expect(before).toMatchObject({ ok: true, rows: 3, anchor: "genesis" });

  await audit({ actor: "system", action: "new" });
  const after = await verifyAuditChain();
  expect(after).toMatchObject({ ok: true, rows: 4 });
});
