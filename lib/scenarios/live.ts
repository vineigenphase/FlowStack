/** ENGINE-V2 Phase 4: the live side of the scenario checks (a connected business's latest successful refresh). */
import { and, desc, eq, inArray } from "drizzle-orm";
import { syncRuns } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { checkOutcome, loadExpected, type CheckRow, type Outcome } from "./check";
import { collectOutcome, SCENARIO_ROOT } from "./run";

export async function latestRunFor(orgId: string): Promise<string | null> {
  const db = await adminDb();
  const [r] = await db
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(and(eq(syncRuns.orgId, orgId), inArray(syncRuns.status, ["ok", "partial"])))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  return r?.id ?? null;
}

export async function liveCheck(id: string, orgId: string): Promise<{ runId: string; rows: CheckRow[]; out: Outcome } | null> {
  const runId = await latestRunFor(orgId);
  if (!runId) return null;
  const out = await collectOutcome(await adminDb(), orgId, runId);
  return { runId, rows: checkOutcome(loadExpected(SCENARIO_ROOT, id), out), out };
}
