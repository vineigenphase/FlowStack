/**
 * Value engine end to end on fixtures/xero/demo-uk-synthetic (SAMPLE data) against in-memory Postgres:
 * activity counts → manual hours → value on v2 recommendations; the private match model (versioned, per run);
 * free-trial gating on the server.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { freshDb } from "./helpers/db";
import { adminDb, withOrg } from "@/lib/db/client";
import { accountActivity, flags, matchModels, orgActivity, orgs, recommendationsV2, syncRuns } from "@/db/schema";
import { recompute, runRefresh } from "@/lib/sync/refresh";
import { FixtureXeroClient } from "@/lib/xero/client";
import { activate, createDraft, seedModel } from "@/lib/match-model/store";
import { ModelError } from "@/lib/match-model/model";
import * as C from "@/lib/api/contract";
import type * as T from "@/lib/api/types";

let close: () => Promise<void>;
let sampleOrg: string;
let realOrg: string;
const NOW = new Date("2026-11-04T10:00:00Z");

beforeAll(async () => {
  close = (await freshDb()).close;
  const db = await adminDb();
  sampleOrg = (await db.insert(orgs).values({ name: "Copperpot (sample)", sample: true, industry: "hospitality" }).returning())[0]!.id;
  realOrg = (await db.insert(orgs).values({ name: "Trial Co (sample fixtures)", industry: "hospitality", plan: "trial" }).returning())[0]!.id;
  for (const o of [sampleOrg, realOrg]) await runRefresh(o, { client: new FixtureXeroClient("demo-uk-synthetic", o), now: NOW });
}, 120_000);
afterAll(() => close());

/** The line's flag in the business's latest refresh (each refresh writes its own flags). */
async function flagOf(org: string, lineKey: string) {
  const runs = await (await adminDb()).select().from(syncRuns).where(eq(syncRuns.orgId, org));
  const latest = runs.sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())[0]!;
  return (await withOrg(org, (tx) => tx.select().from(flags).where(and(eq(flags.lineKey, lineKey), eq(flags.runId, latest.id)))))[0]!;
}

describe("activity → manual hours (phases 1 and 3)", () => {
  it("counts manual journals per account, spots the recurring payroll journal, never stores a narration", async () => {
    const rows = await withOrg(sampleOrg, (tx) => tx.select().from(accountActivity));
    const wages = rows.find((r) => r.code === "477")!.data as Record<string, unknown>;
    expect(wages.mjCount12m).toBe(16); // 12 monthly payroll journals + 4 one-off corrections; the voided one is ignored
    expect(wages.mjMonthsActive).toBe(12);
    expect(wages.mjRecurringPatterns).toBe(1);
    expect(wages.mjInRecurring).toBe(12);
    expect(JSON.stringify(rows)).not.toMatch(/payroll journal|correction|stock count/i);
    const [meta] = await withOrg(sampleOrg, (tx) => tx.select().from(orgActivity));
    expect(meta!.overdueContacts).toBe(3);
  });

  it("the wages line carries manual-journal evidence and its hours a month", async () => {
    const f = await flagOf(sampleOrg, "pl:477");
    expect((f.evidence as { manual_journals?: { count_12m: number; recurring: boolean } }).manual_journals).toMatchObject({ count_12m: 16, recurring: true });
    // 4 one-off journals × 20 min / 12 + 1 recurring schedule × 90 min ≈ 1.6 h a month (plus any bill/bank parts)
    expect(f.manualHoursMonth!).toBeGreaterThanOrEqual((4 * 20) / 12 / 60 + 1.5 - 0.01);
  });

  it("v2 recommendations on a line with manual hours carry hours saved and £, never more hours than the line has", async () => {
    const f = await flagOf(sampleOrg, "pl:477");
    const recs = await withOrg(sampleOrg, (tx) => tx.select().from(recommendationsV2).where(eq(recommendationsV2.flagId, f.id)));
    expect(recs.length).toBeGreaterThan(0);
    for (const r of recs) {
      expect(r.hoursSavedMonth).not.toBeNull();
      expect(r.hoursSavedMonth!).toBeLessThanOrEqual(f.manualHoursMonth! + 0.25);
      expect(r.grossValueYear).toBeGreaterThanOrEqual(0);
      if (r.appCostYear === null) expect(r.netValueYear).toBe(r.grossValueYear);
      expect(r.factors).toBeTruthy();
    }
  });

  it("a second refresh within 7 days reuses the counts (no extra Xero calls for activity)", async () => {
    const r = await runRefresh(sampleOrg, { client: new FixtureXeroClient("demo-uk-synthetic", sampleOrg), now: new Date("2026-11-06T10:00:00Z") });
    const [run] = await (await adminDb()).select().from(syncRuns).where(eq(syncRuns.id, r.runId));
    const step = (run!.steps as { key: string; calls?: number; status: string }[]).find((s) => s.key === "activity")!;
    expect(step.status).toBe("ok");
    expect(step.calls).toBe(0);
  });
});

describe("private match model (phase 0b)", () => {
  it("each run stores the model version that scored it (the seed until one is active)", async () => {
    const runs = await (await adminDb()).select().from(syncRuns).where(eq(syncRuns.orgId, sampleOrg));
    expect(runs.every((r) => r.modelVersion?.includes("default@seed"))).toBe(true);
  });

  it("weights that don't add up to 1 (or are negative) are rejected at write time", async () => {
    const seed = seedModel().model;
    await expect(createDraft({ segment: "default", model: { weights: { ...seed.weights, line_size: 0.6 }, subWeights: seed.subWeights }, by: null })).rejects.toThrow(ModelError);
    await expect(createDraft({ segment: "default", model: { weights: { ...seed.weights, line_size: -0.1, job_fit: 0.95 }, subWeights: seed.subWeights }, by: null })).rejects.toThrow(ModelError);
    await expect(createDraft({ segment: "default", model: { weights: seed.weights, subWeights: { ...seed.subWeights, quality: { rating_score: 0.5, volume_score: 0.4 } } }, by: null })).rejects.toThrow(/quality/);
    await expect(createDraft({ segment: "nonsense", model: seed, by: null })).rejects.toThrow(/segment/);
    expect(await (await adminDb()).select().from(matchModels)).toHaveLength(0);
  });

  it("activating a new model changes scores on the next run, with no deploy; activating another retires it", async () => {
    const f0 = await flagOf(sampleOrg, "pl:477");
    const before = await withOrg(sampleOrg, (tx) => tx.select().from(recommendationsV2).where(eq(recommendationsV2.flagId, f0.id)));
    const seed = seedModel().model;
    const d1 = await createDraft({ segment: "default", model: { weights: { line_size: 0.1, job_fit: 0.3, quality: 0.1, price_fit: 0.5 }, subWeights: seed.subWeights }, by: null });
    await activate(d1.id, null);
    await recompute(sampleOrg);
    const f1 = await flagOf(sampleOrg, "pl:477");
    const after = await withOrg(sampleOrg, (tx) => tx.select().from(recommendationsV2).where(eq(recommendationsV2.flagId, f1.id)));
    const m = (rows: typeof before) => new Map(rows.map((r) => [r.appId, r.match]));
    const changed = [...m(after)].filter(([id, v]) => m(before).has(id) && Math.abs(m(before).get(id)! - v) > 0.01);
    expect(changed.length).toBeGreaterThan(0);
    const [latest] = (await (await adminDb()).select().from(syncRuns).where(eq(syncRuns.orgId, sampleOrg))).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
    expect(latest!.modelVersion).toContain("default@1");

    const d2 = await createDraft({ segment: "default", model: seed, by: null });
    await activate(d2.id, null);
    const rows = await (await adminDb()).select().from(matchModels);
    expect(rows.find((r) => r.id === d1.id)!.status).toBe("retired");
    expect(rows.filter((r) => r.status === "active")).toHaveLength(1);
  });

  it("the API sends match % and factor levels only: never weights, sub-weights, sub-scores or parts", async () => {
    const d = (await C.lineDetail(sampleOrg, "pl:477"))!;
    const json = JSON.stringify(d);
    expect(json).not.toMatch(/weight|sub_weight|normalised|contribution|"parts"|formula|strength_norm/i);
    for (const r of d.recommendations) {
      for (const v of Object.values(r.factors)) expect(v === null || [0, 1, 2, 3].includes(v)).toBe(true);
    }
  });
});

describe("free trial sees KPI lines only (phase 4)", () => {
  it("a trial request for the P&L returns no line names, amounts or recommendations", async () => {
    const pl = (await C.statement(realOrg, "pl")) as T.LockedStatement;
    expect(pl.locked).toBe(true);
    expect(Object.keys(pl).sort()).toEqual(["kind", "label", "lines", "locked", "netMoreYear", "sample"]);
    const json = JSON.stringify(pl);
    expect(json).not.toMatch(/Wages|Salaries|Cost of Goods|"sections"|topApp/);
    expect(await C.lineDetail(realOrg, "pl:477")).toBeNull();
    const s = (await C.summary(realOrg))!;
    expect(s.plan).toBe("trial");
    expect(s.biggestLines).toEqual([]);
    expect(s.totals).toBeNull();
    expect(s.totalsTrial).not.toBeNull();
  });

  it("changing the plan takes effect on the next request, with no re-sync", async () => {
    await (await adminDb()).update(orgs).set({ plan: "business" }).where(eq(orgs.id, realOrg));
    const pl = (await C.statement(realOrg, "pl")) as T.Statement;
    expect("locked" in pl && (pl as unknown as T.LockedStatement).locked === true).toBe(false);
    expect(pl.sections.flatMap((s) => s.lines).some((l) => l.name.includes("Wages"))).toBe(true);
    expect(await C.lineDetail(realOrg, "pl:477")).not.toBeNull();
    const s = (await C.summary(realOrg))!;
    expect(s.totals).not.toBeNull();
    await (await adminDb()).update(orgs).set({ plan: "trial" }).where(eq(orgs.id, realOrg));
    expect(((await C.statement(realOrg, "pl")) as T.LockedStatement).locked).toBe(true);
  });

  it("a sample business always shows everything", async () => {
    expect(((await C.statement(sampleOrg, "pl")) as T.Statement).sections.length).toBeGreaterThan(0);
  });
});
