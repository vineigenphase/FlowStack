/**
 * Value engine §0b: the private match model. Pure: validation, segments and the mapping onto engine v2's ScoringV2.
 * Server only. Nothing here may be imported by a client component (tests/model-privacy.test.ts enforces it).
 *
 * Factors (the brief's names) and what they are in engine v2 (lib/rank/v2/score.ts):
 *   line_size → strength      job_fit → fit (integration + category + functions + keywords + industry)
 *   quality   → quality       price_fit → price
 * job_fit's sub-weights are stored flat and sum to 1; to-scoring splits them back into v2's fit and job_fit.
 */
import { z } from "zod";
import type { ScoringV2 } from "@/lib/catalog/load";

export const FACTORS = ["line_size", "job_fit", "quality", "price_fit"] as const;
export type Factor = (typeof FACTORS)[number];
export const JOB_FIT_PARTS = ["integration_fit", "category_match", "function_match", "keyword_match", "industry_fit"] as const;
export const QUALITY_PARTS = ["rating_score", "volume_score"] as const;

const W = z.number().finite().min(0).max(1);
export const Weights = z.object({ line_size: W, job_fit: W, quality: W, price_fit: W }).strict();
export const SubWeights = z
  .object({
    job_fit: z.object({ integration_fit: W, category_match: W, function_match: W, keyword_match: W, industry_fit: W }).strict(),
    quality: z.object({ rating_score: W, volume_score: W }).strict(),
  })
  .strict();
export type Weights = z.infer<typeof Weights>;
export type SubWeights = z.infer<typeof SubWeights>;
export type Model = { weights: Weights; subWeights: SubWeights };

const TOL = 1e-6;
const sum = (o: Record<string, number>) => Object.values(o).reduce((t, v) => t + v, 0);

/** Weights ≥ 0 that sum to 1, and sub-weights inside job_fit and quality that each sum to 1. Throws otherwise. */
export function validateModel(input: { weights: unknown; subWeights: unknown }): Model {
  const w = Weights.safeParse(input.weights);
  if (!w.success) throw new ModelError(`weights: ${w.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`);
  const s = SubWeights.safeParse(input.subWeights);
  if (!s.success) throw new ModelError(`sub_weights: ${s.error.issues.map((i) => `${i.path.join(".") || "(root)"} ${i.message}`).join("; ")}`);
  if (Math.abs(sum(w.data) - 1) > TOL) throw new ModelError(`weights add up to ${sum(w.data).toFixed(4)}, not 1`);
  if (Math.abs(sum(s.data.job_fit) - 1) > TOL) throw new ModelError(`job_fit sub-weights add up to ${sum(s.data.job_fit).toFixed(4)}, not 1`);
  if (Math.abs(sum(s.data.quality) - 1) > TOL) throw new ModelError(`quality sub-weights add up to ${sum(s.data.quality).toFixed(4)}, not 1`);
  return { weights: w.data, subWeights: s.data };
}

export class ModelError extends Error {}

const r6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** The seed model: the scoring_v2 numbers in catalog/rules.yaml (seed data, read on the server only). */
export function modelFromScoring(s: ScoringV2): Model {
  const jf = s.fit.job_fit;
  return {
    weights: { line_size: s.weights.strength, job_fit: s.weights.fit, quality: s.weights.quality, price_fit: s.weights.price },
    subWeights: {
      job_fit: {
        integration_fit: r6(s.fit.integration_fit),
        category_match: r6(jf * s.job_fit.category_match),
        function_match: r6(jf * s.job_fit.function_match),
        keyword_match: r6(jf * s.job_fit.keyword_match),
        industry_fit: r6(jf * s.job_fit.industry_fit),
      },
      quality: { rating_score: s.quality.rating_score, volume_score: s.quality.volume_score },
    },
  };
}

/** A stored model applied to the base scoring_v2 (whose other settings, e.g. price shares, stay server-side in rules.yaml). */
export function toScoring(base: ScoringV2, m: Model): ScoringV2 {
  const j = m.subWeights.job_fit;
  const rest = 1 - j.integration_fit;
  const split = (x: number) => (rest > TOL ? x / rest : 0.25);
  return {
    ...base,
    weights: { strength: m.weights.line_size, fit: m.weights.job_fit, quality: m.weights.quality, price: m.weights.price_fit },
    fit: { integration_fit: j.integration_fit, job_fit: rest },
    job_fit: { category_match: split(j.category_match), function_match: split(j.function_match), keyword_match: split(j.keyword_match), industry_fit: split(j.industry_fit) },
    quality: { rating_score: m.subWeights.quality.rating_score, volume_score: m.subWeights.quality.volume_score },
  };
}

// ---------- segments ----------

export const REVENUE_BANDS = [
  { key: "lt2m", label: "Under £2m", max: 2_000_000 },
  { key: "2to10m", label: "£2m–£10m", max: 10_000_000 },
  { key: "gt10m", label: "£10m and over", max: Infinity },
] as const;
export const STATEMENT_SEGMENTS = ["pl", "bs", "cf", "trend"] as const;

export function revenueBand(annualRevenue: number): string {
  return REVENUE_BANDS.find((b) => annualRevenue < b.max)!.key;
}

const SEGMENT_RE = /^(default|industry:[a-z_]+|revenue:(lt2m|2to10m|gt10m)|statement:(pl|bs|cf|trend))$/;
export const isSegment = (s: string) => SEGMENT_RE.test(s);

/**
 * Most specific first: statement type, then revenue band, then industry, then default.
 * (The brief: "most specific segment, then industry, then default".)
 */
export function segmentOrder(ctx: { statement: string; annualRevenue: number; industry: string | null }): string[] {
  return [`statement:${ctx.statement}`, `revenue:${revenueBand(ctx.annualRevenue)}`, ...(ctx.industry ? [`industry:${ctx.industry}`] : []), "default"];
}

export type Active = { segment: string; version: number | "seed" | "draft"; model: Model };

export function resolveModel(active: Active[], ctx: Parameters<typeof segmentOrder>[0], seed: Active): Active {
  for (const seg of segmentOrder(ctx)) {
    const hit = active.find((a) => a.segment === seg);
    if (hit) return hit;
  }
  return seed;
}

export const versionLabel = (a: Active) => `${a.segment}@${a.version}`;

// ---------- what the browser may see ----------

/** Coarse levels only (0 Low, 1 Fair, 2 Good, 3 Strong). Never weights, sub-scores or points. */
export type FactorLevels = { line_size: Level; job_fit: Level; quality: Level; price_fit: Level | null };
export type Level = 0 | 1 | 2 | 3;
export const level = (x: number): Level => (x >= 0.75 ? 3 : x >= 0.5 ? 2 : x >= 0.25 ? 1 : 0);
