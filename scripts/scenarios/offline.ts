/**
 * pnpm scenario:offline <id|all> [--verbose] — runs each scenario's fixtures through the real refresh on a throwaway
 * in-memory database, compares with scenarios/<id>/expected.yaml and prints pass/fail (with the v2 trace for any
 * failing line). Never reads .env files or DATABASE_URL. Exits 1 when any scenario fails.
 */
for (const k of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "DATABASE_ADMIN_URL"]) process.env[k] = "";
process.env.LOG_LEVEL = "silent";
process.env.XERO_MODE = "fixtures";
export {};

const { runOffline, SCENARIO_ROOT } = await import("@/lib/scenarios/run");
const { checkOutcome, dataVersion, loadExpected, report, scenarioIds } = await import("@/lib/scenarios/check");

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const want = args.filter((a) => !a.startsWith("--"));
const all = scenarioIds(SCENARIO_ROOT);
const ids = !want.length || want.includes("all") ? all : want;
const unknown = ids.filter((i) => !all.includes(i));
if (unknown.length) {
  console.error(`No scenario ${unknown.join(", ")}. Known: ${all.join(", ")}`);
  process.exit(2);
}
let failed = 0;
for (const id of ids) {
  const exp = loadExpected(SCENARIO_ROOT, id);
  const out = await runOffline(id, new Date(exp.now));
  const rows = checkOutcome(exp, out);
  if (!rows.every((r) => r.pass)) failed++;
  console.log(report(id, rows, out, verbose));
}
console.log(`\n${ids.length - failed}/${ids.length} scenarios pass offline (${dataVersion()})`);
process.exit(failed ? 1 : 0);
