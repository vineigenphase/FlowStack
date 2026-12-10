/**
 * pnpm scenario:check <id> --org <orgId> [--verbose] — compares a connected business's latest successful refresh with
 * scenarios/<id>/expected.yaml. Reads the database named by .env.local (admin connection), read-only.
 */
import { loadEnvFiles } from "../_env";
loadEnvFiles();
process.env.LOG_LEVEL ??= "silent";

const { liveCheck } = await import("@/lib/scenarios/live");
const { report } = await import("@/lib/scenarios/check");

const args = process.argv.slice(2);
const id = args.find((a) => !a.startsWith("--"));
const org = args[args.indexOf("--org") + 1];
if (!id || !org || args.indexOf("--org") < 0) {
  console.error("Usage: pnpm scenario:check <id> --org <orgId>");
  process.exit(2);
}
const res = await liveCheck(id, org);
if (!res) {
  console.error(`No successful refresh for org ${org}.`);
  process.exit(1);
}
const { rows, out, runId } = res;
console.log(`run ${runId}`);
console.log(report(id, rows, out, args.includes("--verbose")));
process.exit(rows.every((r) => r.pass) ? 0 : 1);
