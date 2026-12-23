/**
 * Value engine §0b/§2/§5: the recommendations customers see, with factor levels and value, and the business totals.
 * Server only. The browser gets match %, 0–3 factor levels and £/hours; never weights, sub-scores or constants.
 *
 * ENGINE_VERSION=v2 → engine v2's ranking. v1 → v1's ranking, with hours and £ taken from v2 for the same app on the
 * same line when v2 shortlisted it (phase-0-report decision 5).
 */
import { inArray } from "drizzle-orm";
import { recommendations, recommendationsV2 } from "@/db/schema";
import type { Db } from "@/lib/db/client";
import { env } from "@/lib/env";
import { level, type FactorLevels } from "@/lib/match-model/model";
import { valueConfig } from "./config";
import { grossExact, totals, type Totals, type TotalsLine } from "./value";

export type ServedValue = {
  hoursSavedMonth: number | null;
  grossValueYear: number | null;
  appCostYear: number | null;
  netValueYear: number | null;
  paybackMonths: number | null;
  priceKnown: boolean;
};
export type ServedRec = {
  flagId: string;
  appId: string;
  rank: number;
  match: number;
  inUse: boolean;
  kind: "add" | "change" | null;
  reason: string;
  factors: FactorLevels;
  value: ServedValue;
};

type V1 = typeof recommendations.$inferSelect;
type V2 = typeof recommendationsV2.$inferSelect;

const NO_VALUE: ServedValue = { hoursSavedMonth: null, grossValueYear: null, appCostYear: null, netValueYear: null, paybackMonths: null, priceKnown: false };

function valueOf(r: V2 | undefined): ServedValue {
  if (!r || r.hoursSavedMonth === null) return r ? { ...NO_VALUE, priceKnown: Boolean(r.priceKnown) } : NO_VALUE;
  return { hoursSavedMonth: r.hoursSavedMonth, grossValueYear: r.grossValueYear, appCostYear: r.appCostYear, netValueYear: r.netValueYear, paybackMonths: r.paybackMonths, priceKnown: Boolean(r.priceKnown) };
}

function levelsV2(f: unknown): FactorLevels | null {
  const x = f as { line_size?: number; job_fit?: number; quality?: number; price_fit?: number | null } | null;
  if (!x || typeof x.line_size !== "number") return null;
  return { line_size: level(x.line_size), job_fit: level(x.job_fit ?? 0), quality: level(x.quality ?? 0), price_fit: typeof x.price_fit === "number" ? level(x.price_fit) : null };
}

function levelsV1(c: unknown, priceKnown: boolean): FactorLevels {
  const x = (c ?? {}) as { strength_norm?: number; fit_with_in_use?: number; peer_results?: number; price_fit?: number };
  return { line_size: level(x.strength_norm ?? 0), job_fit: level(x.fit_with_in_use ?? 0), quality: level(x.peer_results ?? 0.5), price_fit: priceKnown ? level(x.price_fit ?? 0.5) : null };
}

export async function servedRecs(tx: Db, flagIds: string[]): Promise<ServedRec[]> {
  if (!flagIds.length) return [];
  const v2 = await tx.select().from(recommendationsV2).where(inArray(recommendationsV2.flagId, flagIds));
  const v2By = new Map(v2.map((r) => [`${r.flagId}|${r.appId}`, r]));
  if (env().ENGINE_VERSION === "v2") {
    return v2.map((r) => ({
      flagId: r.flagId, appId: r.appId, rank: r.rank, match: Math.round(r.match * 10) / 10, inUse: r.inUse, kind: r.kind, reason: r.reason,
      factors: levelsV2(r.factors) ?? levelsV1(null, false),
      value: valueOf(r),
    }));
  }
  const v1: V1[] = await tx.select().from(recommendations).where(inArray(recommendations.flagId, flagIds));
  return v1.map((r) => {
    const twin = v2By.get(`${r.flagId}|${r.appId}`);
    const value = valueOf(twin);
    return {
      flagId: r.flagId, appId: r.appId, rank: r.rank, match: Math.round(r.match * 10) / 10, inUse: r.inUse, kind: r.kind, reason: r.reason,
      factors: levelsV2(twin?.factors) ?? levelsV1(r.components, value.priceKnown),
      value,
    };
  });
}

/** The pick a line's value is counted on: the best-ranked app not already in use. */
export function topPick(recs: ServedRec[]): ServedRec | null {
  return [...recs].sort((a, b) => a.rank - b.rank).find((r) => !r.inUse) ?? null;
}

/** Business totals over the given flagged lines (top pick per line, each app's cost once). */
export function servedTotals(lines: { flagId: string; manualHoursMonth: number | null }[], recs: ServedRec[]): Totals {
  const cfg = valueConfig();
  const by = new Map<string, ServedRec[]>();
  for (const r of recs) by.set(r.flagId, [...(by.get(r.flagId) ?? []), r]);
  const rows: TotalsLine[] = lines.map((l) => {
    const top = topPick(by.get(l.flagId) ?? []);
    const h = top?.value.hoursSavedMonth ?? null;
    return {
      manual: l.manualHoursMonth ?? 0,
      top: top && h !== null ? { appId: top.appId, hoursSavedMonth: h, grossExact: grossExact(h, cfg), costExact: top.value.appCostYear } : null,
    };
  });
  return totals(rows, cfg);
}
