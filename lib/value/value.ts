/**
 * Value engine §2: value saved (private model). Pure. Constants come from catalog/value.yaml via valueConfig().
 *
 *   gross_value_year = hours_saved_month × 12 × HOURLY_COST × REALISATION
 *   app_cost_year    = cheapest paid tier × periods a year × (SEATS if per user / per employee)
 *                      0 if the app only has a free plan; null if no price is published (or it's usage/quote only)
 *   net_value_year   = gross − (cost or 0)
 *   payback_months   = cost / (gross / 12)        null when cost is 0 or null
 *
 * Business totals: the top pick per flagged line; each distinct app's cost counted once.
 */
import type { PricingTier } from "@/lib/appdb/schema";
import type { ValueConfig } from "./config";

const PER_YEAR = { month: 12, year: 1, one_off: 1 } as const;

export type AppCost = { annual: number | null; tier: string | null; perSeat: boolean };

/** The app's yearly cost for this business. Uses the cheapest paid tier we can cost (as the v2 price factor does). */
export function appCostYear(tiers: PricingTier[] | null | undefined, cfg: ValueConfig): AppCost {
  const list = tiers ?? [];
  const costed = list
    .filter((t) => t.price_gbp !== null && (t.unit === "org" || t.unit === "user" || t.unit === "employee"))
    .map((t) => {
      const perSeat = t.unit !== "org";
      return { tier: t.name, perSeat, annual: t.price_gbp! * PER_YEAR[t.period] * (perSeat ? cfg.seats : 1) };
    });
  const paid = costed.filter((c) => c.annual > 0).sort((a, b) => a.annual - b.annual);
  if (paid.length) return paid[0]!;
  if (costed.length) return { annual: 0, tier: costed[0]!.tier, perSeat: false }; // a free plan only
  return { annual: null, tier: null, perSeat: false };
}

export type RecValue = {
  hoursSavedMonth: number;
  grossValueYear: number;
  appCostYear: number | null;
  netValueYear: number;
  paybackMonths: number | null;
  priceKnown: boolean;
};

const r0 = (n: number) => Math.round(n);
const r1 = (n: number) => Math.round(n * 10) / 10;

export function recValue(hoursSavedMonth: number, cost: AppCost, cfg: ValueConfig): RecValue {
  const gross = hoursSavedMonth * 12 * cfg.derived.hourlyCost * cfg.realisation;
  const c = cost.annual;
  return {
    hoursSavedMonth,
    grossValueYear: r0(gross),
    appCostYear: c === null ? null : r0(c),
    netValueYear: r0(gross - (c ?? 0)),
    paybackMonths: c && c > 0 && gross > 0 ? r1(c / (gross / 12)) : null,
    priceKnown: c !== null,
  };
}

export type TotalsLine = {
  manual: number;
  /** The line's top pick (first app not already in use), or null. */
  top: { appId: string; hoursSavedMonth: number; grossExact: number; costExact: number | null } | null;
};
export type Totals = { lines: number; manual: number; hours: number; gross: number; cost: number; net: number; apps: number; fte: number };

/** Gross before rounding, so totals don't add up rounding errors line by line. */
export const grossExact = (hoursSavedMonth: number, cfg: ValueConfig) => hoursSavedMonth * 12 * cfg.derived.hourlyCost * cfg.realisation;

export function totals(lines: TotalsLine[], cfg: ValueConfig): Totals {
  const costs = new Map<string, number>();
  let manual = 0;
  let hours = 0;
  let gross = 0;
  for (const l of lines) {
    manual += l.manual;
    if (!l.top) continue;
    hours += l.top.hoursSavedMonth;
    gross += l.top.grossExact;
    if (!costs.has(l.top.appId)) costs.set(l.top.appId, l.top.costExact ?? 0);
  }
  const cost = [...costs.values()].reduce((t, c) => t + c, 0);
  return {
    lines: lines.length,
    manual: Math.round(manual * 2) / 2,
    hours: Math.round(hours * 2) / 2,
    gross: r0(gross),
    cost: r0(cost),
    net: r0(gross - cost),
    apps: costs.size,
    fte: Math.round(((hours * 12) / cfg.derived.hoursPerYear) * 100) / 100,
  };
}

/** Headcount lever: off unless fte ≥ min_fte AND the business said it plans to hire in finance. Replaces the headline. */
export function avoidedHire(fte: number, planningHire: boolean, cfg: ValueConfig): number | null {
  return planningHire && fte >= cfg.headcount.min_fte ? r0(cfg.derived.loadedCost) : null;
}

/**
 * Cash released from faster collection: only when an AR app is the top pick and DSO exceeds terms by more than
 * dso_excess_days. trade_debtors × (DSO − target) / DSO, × cost of capital a year. Never merged into net.
 */
export function cashReleased(input: { arTopPick: boolean; dso: number | null; termsDays: number | null; tradeDebtors: number }, cfg: ValueConfig) {
  const { dso, tradeDebtors } = input;
  if (!input.arTopPick || dso === null || !(dso > 0) || !(tradeDebtors > 0)) return null;
  const target = input.termsDays ?? cfg.collection.target_dso_days;
  if (dso - target <= cfg.collection.dso_excess_days) return null;
  const released = (tradeDebtors * (dso - target)) / dso;
  return { cashReleased: r0(released), valueYear: r0(released * cfg.collection.cost_of_capital) };
}
