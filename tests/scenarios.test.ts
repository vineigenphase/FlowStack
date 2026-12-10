/**
 * ENGINE-V2 Phase 4: scenario generator, checker, Xero import writer and the bill-lines probe. Pure (no database).
 * The eight scenarios themselves run through the real pipeline in scenarios-offline.test.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "@/lib/scenarios/model";
import { SCENARIOS } from "@/lib/scenarios/specs";
import { checkOutcome, Expected, loadExpected, scenarioIds, type Outcome, type OutcomeFlag } from "@/lib/scenarios/check";
import { SCENARIO_ROOT } from "@/lib/scenarios/run";
import { apps as catalogApps } from "@/lib/catalog/load";
import { catalogFingerprints } from "@/lib/detect";
import { matchSupplier } from "@/lib/detect/match";
import { normaliseName } from "@/lib/detect/normalise";
import { importRows, toCsv, writeImports } from "@/lib/scenarios/xero-import";
import { probeContacts } from "@/lib/detect";
import { parseReport } from "@/lib/xero/parse-report";

const flag = (p: Partial<OutcomeFlag>): OutcomeFlag => ({
  lineKey: "pl:310", name: "COGS", state: "flagged", band: "high", rawBand: "high", ruleId: "cost_of_sales_stock", materiality: 0.3, oneOff: false,
  candidates: ["katana", "cin7", "unleashed", "brightpearl"], inUse: [], v2: [], ...p,
});
const outcome = (p: Partial<Outcome> = {}): Outcome => ({ flags: [], queue: [], apps: [], ...p });
const exp = (p: Record<string, unknown>) => Expected.parse({ id: "t", sample: true, now: "2026-11-04T10:00:00Z", ...p });
const fails = (rows: { pass: boolean }[]) => rows.filter((r) => !r.pass).length;

describe("the books each scenario builds", () => {
  it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s balances, every account has a reporting row, and is labelled sample", (_id, spec) => {
    const b = build(spec); // throws if a balance sheet or the trial balance doesn't balance
    expect(spec.orgName).toMatch(/\(sample\)$/);
    const pl = parseReport(b.files["pl.json"]);
    const monthly = parseReport(b.files["pl-monthly.json"]);
    const bs = parseReport(b.files["bs-monthly.json"]);
    expect(monthly.columns.length - 1).toBe(12);
    expect(bs.columns.length - 1).toBe(12);
    // Year to date (Apr–Oct) = the sum of the 7 newest monthly columns, for every P&L account.
    for (const row of pl.rows.filter((r) => r.accountId)) {
      const m = monthly.rows.find((x) => x.accountId === row.accountId)!;
      expect(m.values.slice(0, 7).reduce((t, v) => t + v, 0)).toBeCloseTo(row.values[0]!, 1);
    }
    expect(b.bills.length).toBeGreaterThan(0);
  });

  it("S2: debtor days rise from 38 to 55 by the trend formula", () => {
    const b = build(SCENARIOS.find((s) => s.id === "saas-debtors")!);
    const rev = b.plByMonth.get("200")!;
    const dd = (i: number) => (b.balByMonth.get("610")![i]! / ((rev[i]! + rev[i - 1]! + rev[i - 2]!) * 4)) * 365;
    expect(dd(8)).toBeCloseTo(38, 0);
    expect(dd(12)).toBeCloseTo(55, 0);
  });

  it("S6: Pleo's last bill is in September 2026 and another bill is entered after the leeway", () => {
    const b = build(SCENARIOS.find((s) => s.id === "lapsing-pleo")!);
    expect(b.bills.filter((x) => x.contact.startsWith("Pleo")).at(-1)!.date).toBe("2026-09-15");
    expect(b.bills.some((x) => x.date >= "2026-10-23")).toBe(true);
  });
});

describe("checkOutcome", () => {
  it("passes a flagged line with the right band, candidates and in-use app", () => {
    const e = exp({ must_flag: [{ line: "pl:310", min_band: "high", top3_any_of: ["cin7"], first_any_of: ["katana"] }] });
    expect(fails(checkOutcome(e, outcome({ flags: [flag({})] })))).toBe(0);
  });

  it("fails on a lower band, a missing line, too few candidates and a wrong first app", () => {
    const e = exp({ must_flag: [{ line: "pl:310", min_band: "high", first_any_of: ["cin7"] }, { line: "bs:630" }] });
    const rows = checkOutcome(e, outcome({ flags: [flag({ band: "medium", candidates: ["katana", "x"] })] }));
    expect(rows.find((r) => r.check.includes("flagged ≥"))!.pass).toBe(false);
    expect(rows.find((r) => r.check.includes("candidates"))!.pass).toBe(false);
    expect(rows.find((r) => r.check.includes("rank 1"))!.pass).toBe(false);
    expect(rows.find((r) => r.line === "bs:630")!.pass).toBe(false);
  });

  it("must_not_flag accepts covered, fine and missing lines; no_high_flags catches any high flag", () => {
    const e = exp({ must_not_flag: ["pl:477", "pl:999"], no_high_flags: true });
    expect(fails(checkOutcome(e, outcome({ flags: [flag({ lineKey: "pl:477", state: "covered" })] })))).toBe(0);
    expect(fails(checkOutcome(e, outcome({ flags: [flag({ lineKey: "pl:477" })] })))).toBe(2);
  });

  it("a one-off must carry the note AND have dropped exactly one band", () => {
    const e = exp({ one_off: [{ line: "pl:441", max_band: "low" }] });
    expect(fails(checkOutcome(e, outcome({ flags: [flag({ lineKey: "pl:441", state: "fine", oneOff: true, rawBand: "medium", band: "low" })] })))).toBe(0);
    expect(fails(checkOutcome(e, outcome({ flags: [flag({ lineKey: "pl:441", state: "fine", oneOff: true, rawBand: "low", band: "low" })] })))).toBe(0);
    expect(fails(checkOutcome(e, outcome({ flags: [flag({ lineKey: "pl:441", state: "fine", oneOff: false, rawBand: "medium", band: "medium" })] })))).toBe(2);
  });

  it("queue items, lifecycle questions and app states", () => {
    const e = exp({ queue: [{ kind: "unknown_supplier", reason_includes: "tillflow" }], lifecycle_questions: ["pleo"], apps: [{ app: "deputy", state: "active" }], not_detected: ["stripe"] });
    const good = outcome({
      queue: [{ kind: "unknown_supplier", ref: {}, reason: '"Tillflow Ltd" is paid from a software account', priority: "normal" }],
      apps: [
        { appId: "pleo", state: "lapsing", present: true, cycle: "monthly", lastPaid: "2026-09-15" },
        { appId: "deputy", state: "active", present: true, cycle: "monthly", lastPaid: "2026-10-15" },
      ],
    });
    expect(fails(checkOutcome(e, good))).toBe(0);
    const bad = outcome({ apps: [{ appId: "pleo", state: "inactive", present: false, cycle: "monthly", lastPaid: null }, { appId: "stripe", state: "active", present: true, cycle: null, lastPaid: null }] });
    expect(fails(checkOutcome(e, bad))).toBe(4);
  });
});

describe("bill-lines probe (S8)", () => {
  const row = (contactId: string, nameNorm: string, month: string, amount: number, source = "bill") => ({ contactId, nameNorm, month, amount, source });
  const months = ["2026-08-01", "2026-09-01", "2026-10-01"];
  it("asks only for unmatched, subscription-like bill suppliers whose codes we don't know", () => {
    const rows = [
      ...months.map((m) => row("tillflow", "tillflow", m, 79)), // unknown, small, monthly → probe
      ...months.map((m) => row("dext", "dext software", m, 30)), // matches a fingerprint → no
      ...months.map((m) => row("brakes", "brakes bros", m, 30_000)), // too big → no
      row("oneoff", "kendrick shaw llp", "2026-07-01", 400), // one month → no
      ...months.map((m) => row("bankonly", "some vendor", m, 50, "bank")), // bank lines carry codes already → no
      ...months.map((m) => row("known", "known vendor", m, 50)), // codes already seen → no
    ];
    const hints = new Map([["known", { accountCodes: new Set(["485"]) }]]);
    expect(probeContacts(rows, hints, [{ appId: "dext", pattern: "dext software" }])).toEqual(["tillflow"]);
  });
});

describe("Xero import files", () => {
  const spec = SCENARIOS.find((s) => s.id === "unknown-supplier")!;
  const b = build(spec);
  it("follows the template's own header row and column order", () => {
    const csv = toCsv(["*ContactName", "Reference", "*AccountCode", "Extra Column"], [{ contactname: "A, Ltd", accountcode: "485", reference: "x" }], "t.csv");
    expect(csv.split("\r\n")[0]).toBe("*ContactName,Reference,*AccountCode,Extra Column");
    expect(csv.split("\r\n")[1]).toBe('"A, Ltd",x,485,');
  });

  it("refuses a template with a required column it can't fill", () => {
    expect(() => toCsv(["*ContactName", "*MysteryField"], [{ contactname: "A" }], "t.csv")).toThrow(/MysteryField/);
  });

  it("manual journals balance per date, and use no bank or system account", () => {
    const { journals } = importRows(spec, b);
    const byDate = new Map<string, number>();
    for (const j of journals) byDate.set(String(j.date), (byDate.get(String(j.date)) ?? 0) + Number(j.amount));
    for (const v of byDate.values()) expect(Math.abs(v)).toBeLessThan(0.01);
    for (const code of ["090", "610", "800", "820", "960"]) expect(journals.some((j) => j.accountcode === code)).toBe(false);
  });

  it("writes nothing without templates and says which are missing", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "fs-imp-"));
    const r = writeImports(spec, b, path.join(tmp, "out"), path.join(tmp, "no-templates"));
    expect(r.written).toEqual([]);
    expect(r.missing.length).toBe(5);
  });
});

describe("golden answers rest on the catalogue, not on a snapshot of the app database", () => {
  // The Xero app database (data/xero-apps) will change. Golden answers may only name curated catalogue apps
  // (catalog/apps.yaml), so a data change can move rankings but never leave an answer pointing at a vanished id.
  const ids = scenarioIds(SCENARIO_ROOT);
  const catalogue = new Map(catalogApps().map((a) => [a.id, a]));
  const named = (e: Expected) => [
    ...e.must_flag.flatMap((m) => [...m.top3_any_of, ...m.top3_includes, ...m.first_any_of, ...m.in_use]),
    ...e.rank_checks.flatMap((r) => r.top3_any_of),
    ...e.apps.map((a) => a.app),
    ...e.not_detected,
    ...e.lifecycle_questions,
  ];

  it.each(ids)("%s names only catalogue apps (no xa-/ext- listing ids)", (id) => {
    for (const app of named(loadExpected(SCENARIO_ROOT, id))) {
      expect(app, `${id}: ${app}`).not.toMatch(/^(xa|ext)-/);
      expect(catalogue.has(app), `${id}: ${app} is not in catalog/apps.yaml`).toBe(true);
    }
  });

  it.each(ids)("%s: every app it expects detected has a bill whose supplier matches that app's fingerprint", (id) => {
    const e = loadExpected(SCENARIO_ROOT, id);
    const spec = SCENARIOS.find((s) => s.id === id)!;
    const fps = catalogFingerprints();
    const expectSeen = [...e.apps.filter((a) => a.present !== false).map((a) => a.app), ...e.lifecycle_questions, ...e.must_flag.flatMap((m) => m.in_use)];
    for (const app of expectSeen) {
      const hit = spec.bills.some((b) => matchSupplier(normaliseName(b.contact), fps)?.appId === app);
      expect(hit, `${id}: no bill supplier matches ${app}'s fingerprints (catalog/apps.yaml changed?)`).toBe(true);
    }
    for (const app of e.not_detected) {
      expect(spec.bills.some((b) => matchSupplier(normaliseName(b.contact), fps)?.appId === app), `${id}: a bill matches ${app}`).toBe(false);
    }
  });
});
