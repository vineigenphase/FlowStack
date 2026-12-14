/**
 * pnpm audit:verify: recompute the audit log's hash chain (SECURITY-BUILD §5.1). Exit 1 if any row was edited, removed
 * or inserted out of order. Prints the anchor and the last hash; compare the anchor with the last monthly export.
 * Read-only. Refuses a remote database (production included) unless --remote-confirmed AND FLOWSTACK_ALLOW_REMOTE=1.
 */
import { loadEnvFiles } from "./_env";
import { guardEnv } from "./guard-env";

loadEnvFiles();
guardEnv();

const { verifyAuditChain } = await import("@/lib/audit/verify");

const r = await verifyAuditChain();
console.log(`${r.rows} rows, anchor ${r.anchor ?? "(empty)"}, last hash ${r.lastHash ?? "(empty)"}`);
for (const b of r.breaks.slice(0, 50)) console.log(`BREAK seq=${b.seq ?? "-"} id=${b.id}: ${b.problem}`);
if (r.breaks.length > 50) console.log(`... and ${r.breaks.length - 50} more`);
console.log(r.ok ? "audit chain OK" : `audit chain BROKEN (${r.breaks.length})`);
process.exit(r.ok ? 0 : 1);
