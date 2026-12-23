/** Value engine phase 3: manual-journal aggregation is pure, counts posted journals only and keeps no narration. */
import { describe, expect, it } from "vitest";
import { accountActivity, classifyCreator, patternHash } from "@/lib/activity/aggregate";

describe("narration patterns", () => {
  it("normalising drops dates, numbers and months, so monthly journals share one hash", () => {
    expect(patternHash("Payroll journal January 2026")).toBe(patternHash("Payroll journal March 2026"));
    expect(patternHash("Stock count 01/2026")).toBe(patternHash("Stock count 02/2026"));
    expect(patternHash("Payroll journal")).not.toBe(patternHash("Accruals reversal"));
    expect(patternHash("12/03/2026")).toBeNull();
  });
  it("the hash is 16 hex characters and does not contain the narration", () => {
    const h = patternHash("Director loan to J Smith");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
  });
});

describe("who created a journal", () => {
  it("an app name in the creator marks it as posted by an app; a person otherwise; nothing means unknown", () => {
    const apps = [{ id: "deputy", name: "Deputy" }, { id: "staffology", name: "Staffology" }];
    expect(classifyCreator("Deputy integration", apps, [])).toEqual({ kind: "app", app: "Deputy" });
    expect(classifyCreator("Jane Smith", apps, []).kind).toBe("person");
    expect(classifyCreator(null, apps, []).kind).toBe("unknown");
  });
});

describe("accountActivity", () => {
  const j = (id: string, date: string, status: string, hash: string | null, codes: string[]) => ({ journalId: id, date, status, patternHash: hash, lines: codes.map((code) => ({ code, abs: 100 })), creatorKind: null, creatorApp: null });
  const months = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
  const journals = [
    ...months.map((m, i) => j(`p${i}`, `${m}-28`, "POSTED", "aaaa", ["477", "825"])),
    j("x1", "2026-03-10", "POSTED", "bbbb", ["477"]),
    j("v1", "2026-03-11", "VOIDED", "cccc", ["477"]),
    j("old", "2025-01-01", "POSTED", "aaaa", ["477"]),
  ];
  const counts = { bills: new Map([["310", 7]]), sales: new Map<string, number>(), bank: new Map([["404", 3]]) };
  const out = accountActivity({ journals, counts, since: "2025-07-01", recurringMinMonths: 6, appIdOf: () => null });
  const by = new Map(out.map((a) => [a.code, a]));
  it("counts posted journals in the window only, and finds the recurring pattern", () => {
    expect(by.get("477")).toMatchObject({ mjCount12m: 7, mjMonthsActive: 6, mjRecurringPatterns: 1, mjInRecurring: 6, automatedBy: null });
    expect(by.get("825")!.mjCount12m).toBe(6);
  });
  it("carries bill and bank counts for accounts with no journals", () => {
    expect(by.get("310")).toMatchObject({ bills12m: 7, mjCount12m: 0 });
    expect(by.get("404")!.bankLines12m).toBe(3);
  });
});
