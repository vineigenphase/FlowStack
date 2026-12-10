/**
 * ENGINE-V2 Phase 4 §4.3: the eight test businesses through the real refresh on throwaway in-memory databases, each
 * compared with scenarios/<id>/expected.yaml. This is `pnpm scenario:offline all` in CI.
 */
import { describe, expect, it } from "vitest";
import { checkOutcome, loadExpected, report, scenarioIds } from "@/lib/scenarios/check";
import { runOffline, SCENARIO_ROOT } from "@/lib/scenarios/run";

const ids = scenarioIds(SCENARIO_ROOT);

describe("scenarios offline", () => {
  it("there are eight", () => expect(ids).toHaveLength(8));
  it.each(ids)("%s matches its golden answers", async (id) => {
    const exp = loadExpected(SCENARIO_ROOT, id);
    const out = await runOffline(id, new Date(exp.now));
    const rows = checkOutcome(exp, out);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.pass), report(id, rows, out)).toBe(true);
  }, 180_000);
});
