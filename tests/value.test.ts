/**
 * Value engine §1–2: hours and value saved. Numbers from the owner's brief (Test Company Ltd sample), ±£1 rounding.
 */
import { describe, expect, it } from "vitest";
import { valueConfig } from "@/lib/value/config";
import { hoursSaved, manualHours, type AccountActivity, type OrgActivity } from "@/lib/value/hours";
import { appCostYear, avoidedHire, cashReleased, grossExact, recValue, totals, type TotalsLine } from "@/lib/value/value";
import type { PricingTier } from "@/lib/appdb/schema";

const cfg = valueConfig();
const tier = (p: Partial<PricingTier>): PricingTier => ({ name: "Standard", price_gbp: 10, period: "month", unit: "org", ...p });
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(1);

describe("constants (catalog/value.yaml)", () => {
  it("loaded cost £70,750, 1,702.5 hours a year, £41.56 an hour", () => {
    expect(cfg.derived.loadedCost).toBe(70_750);
    expect(cfg.derived.hoursPerYear).toBe(1_702.5);
    expect(cfg.derived.hourlyCost).toBeCloseTo(41.56, 2);
  });
});

describe("per recommendation", () => {
  it("12.5 h/mo → gross £4,675; A2X at £22.10/mo → cost £265, net £4,410, payback 0.7 months", () => {
    const v = recValue(12.5, appCostYear([tier({ price_gbp: 22.1 })], cfg), cfg);
    near(v.grossValueYear, 4_675);
    near(v.appCostYear!, 265);
    near(v.netValueYear, 4_410);
    expect(v.paybackMonths).toBe(0.7);
    expect(v.priceKnown).toBe(true);
  });

  it("Omono at £49 per user → £49 × 12 × 3 seats = £1,764", () => {
    expect(appCostYear([tier({ price_gbp: 49, unit: "user" })], cfg).annual).toBe(1_764);
  });

  it("no published price → cost null, net = gross, price_known false", () => {
    for (const tiers of [[], [tier({ price_gbp: null })], [tier({ unit: "transaction" })]]) {
      const v = recValue(10, appCostYear(tiers, cfg), cfg);
      expect(v.appCostYear).toBeNull();
      expect(v.netValueYear).toBe(v.grossValueYear);
      expect(v.priceKnown).toBe(false);
      expect(v.paybackMonths).toBeNull();
    }
  });

  it("a free plan only → cost 0, no payback; a paid tier wins over a free one", () => {
    expect(appCostYear([tier({ price_gbp: 0 })], cfg).annual).toBe(0);
    expect(recValue(5, appCostYear([tier({ price_gbp: 0 })], cfg), cfg).paybackMonths).toBeNull();
    expect(appCostYear([tier({ price_gbp: 0 }), tier({ price_gbp: 30 }), tier({ price_gbp: 20 })], cfg).annual).toBe(240);
    expect(appCostYear([tier({ price_gbp: 300, period: "year" })], cfg).annual).toBe(300);
  });
});

describe("business totals", () => {
  it("hours 97.5, gross £36,465, cost £6,795 (A2X counted once), net £29,670, fte 0.69", () => {
    const a2x = 22.1 * 12;
    const hours = [12.5, 6, 4, 9, 3.5, 5, 7, 4.5, 2, 6.5, 3, 8, 5.5, 4, 2.5, 3, 4, 2.5, 3, 2]; // 20 lines, Σ 97.5
    expect(hours.reduce((t, h) => t + h, 0)).toBe(97.5);
    // 12 distinct apps; A2X is the top pick on three lines (Shopify, Amazon, clearing account).
    const others = [800, 1200, 456, 999.8, 600, 300, 540, 1134, 0, 300, 200]; // Σ 6,529.8
    const ids = ["a2x", "a2x", "a2x", ...others.map((_, i) => `app${i}`), ...others.slice(0, 6).map((_, i) => `app${i}`)];
    const cost = (id: string) => (id === "a2x" ? a2x : others[Number(id.slice(3))]!);
    const lines: TotalsLine[] = hours.map((h, i) => ({ manual: h + 1, top: { appId: ids[i]!, hoursSavedMonth: h, grossExact: grossExact(h, cfg), costExact: cost(ids[i]!) } }));
    const t = totals(lines, cfg);
    expect(t.lines).toBe(20);
    expect(t.hours).toBe(97.5);
    near(t.gross, 36_465);
    near(t.cost, 6_795);
    near(t.net, 29_670);
    expect(t.apps).toBe(12);
    expect(t.fte).toBe(0.69);
    expect(t.manual).toBe(117.5);
  });

  it("a line without a top pick counts its manual hours but no value", () => {
    const t = totals([{ manual: 4, top: null }], cfg);
    expect(t).toMatchObject({ lines: 1, manual: 4, hours: 0, gross: 0, cost: 0, net: 0, apps: 0 });
  });
});

describe("levers", () => {
  it("avoided hire only at fte ≥ 0.8 and when the business plans to hire; equals the loaded cost", () => {
    expect(avoidedHire(0.9, true, cfg)).toBe(70_750);
    expect(avoidedHire(0.9, false, cfg)).toBeNull();
    expect(avoidedHire(0.79, true, cfg)).toBeNull();
  });
  it("cash released only with an AR top pick and DSO more than 15 days over terms", () => {
    expect(cashReleased({ arTopPick: true, dso: 60, termsDays: 30, tradeDebtors: 120_000 }, cfg)).toEqual({ cashReleased: 60_000, valueYear: 4_800 });
    expect(cashReleased({ arTopPick: true, dso: 44, termsDays: 30, tradeDebtors: 120_000 }, cfg)).toBeNull();
    expect(cashReleased({ arTopPick: false, dso: 90, termsDays: 30, tradeDebtors: 120_000 }, cfg)).toBeNull();
  });
});

describe("manual hours (phase 1)", () => {
  const act = (p: Partial<AccountActivity>): AccountActivity => ({
    code: "477", mjCount12m: 0, mjMonthsActive: 0, mjValue12m: 0, mjRecurringPatterns: 0, mjInRecurring: 0, bills12m: 0, salesInvoices12m: 0, bankLines12m: 0, automatedBy: null, ...p,
  });
  const org = (a: AccountActivity[], overdue = 0): OrgActivity => ({ overdueContacts: overdue, byCode: new Map(a.map((x) => [x.code, x])) });
  const line = { kind: "pl" as const, lineKey: "pl:477", code: "477", category: "wages" };

  it("20 min a journal, 4 a bill, 3 a sales invoice, 2 a bank line, averaged per month", () => {
    // 36 journals × 20 + 120 bills × 4 + 60 invoices × 3 + 180 bank lines × 2 = 720 + 480 + 180 + 360 = 1,740 min a year
    const h = manualHours(line, org([act({ mjCount12m: 36, bills12m: 120, salesInvoices12m: 60, bankLines12m: 180 })]), cfg)!;
    expect(h.hours).toBeCloseTo(1_740 / 12 / 60, 2);
    expect(h.capped).toBe(false);
    expect(h.evidence?.manualJournals12m).toBe(36);
  });

  it("a recurring schedule is 90 min a month and its journals aren't counted twice", () => {
    const h = manualHours(line, org([act({ mjCount12m: 12, mjInRecurring: 12, mjRecurringPatterns: 1 })]), cfg)!;
    expect(h.hours).toBe(1.5);
    expect(h.evidence?.recurring).toBe(true);
  });

  it("caps an account at 40 h a month and says so", () => {
    const h = manualHours(line, org([act({ mjCount12m: 5_000 })]), cfg)!;
    expect(h.hours).toBe(40);
    expect(h.capped).toBe(true);
  });

  it("journals an app created lower the hours by that share", () => {
    const h = manualHours(line, org([act({ mjCount12m: 36, automatedBy: { name: "Payroll app", appId: null, share: 0.5 } })]), cfg)!;
    expect(h.hours).toBeCloseTo((36 * 20 * 0.5) / 12 / 60, 2);
  });

  it("debtor-day trend lines use sales invoices and overdue contacts across the business; no activity → null", () => {
    const h = manualHours({ kind: "trend", lineKey: "trend:debtor_days", code: null, category: null }, org([act({ salesInvoices12m: 240 }), act({ code: "200", salesInvoices12m: 120 })], 6), cfg)!;
    expect(h.hours).toBeCloseTo((360 * 3) / 12 / 60 + 1, 2);
    expect(manualHours({ kind: "trend", lineKey: "trend:stock_days", code: null, category: null }, org([]), cfg)).toBeNull();
    expect(manualHours(line, org([]), cfg)).toBeNull();
  });

  it("hours saved = min(manual, manual × (0.35 + 0.65 × job_fit)), to the nearest 0.5", () => {
    expect(hoursSaved(20, 1, cfg)).toBe(20);
    expect(hoursSaved(20, 0, cfg)).toBe(7);
    expect(hoursSaved(15, 0.5, cfg)).toBe(10); // 15 × 0.675 = 10.125
    expect(hoursSaved(10, 2, cfg)).toBe(10);
  });
});
