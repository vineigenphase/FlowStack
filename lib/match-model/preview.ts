/**
 * Value engine §0b: preview a draft match model against the active one on a business's latest run.
 * Admin only (owner connection for the answer key; withOrg for the business's figures). Server only.
 *
 * Reports: how many lines' top pick changes, a per-line before/after, and top-5 accuracy against the answer key
 * (match_model_labels: an admin's "Fits" / "Doesn't" per line and app): the share of labelled "Fits" apps that land
 * in the top 5, and the share of "Doesn't" apps kept out of it.
 */
import { and, desc, eq } from "drizzle-orm";
import { detectedApps, flags, matchModelLabels, orgs, statementLines, statements } from "@/db/schema";
import { adminDb, withOrg } from "@/lib/db/client";
import { inArray } from "drizzle-orm";
import { rulesFile } from "@/lib/catalog/load";
import { rankFlagsV2, type V2Line } from "@/lib/rank/v2/run";
import { v2Apps } from "@/lib/rank/v2/apps";
import { monthsBetween } from "@/lib/signals/run";
import type { FlagOut } from "@/lib/signals/compute";
import { activeModels, seedModel } from "./store";
import { resolveModel, toScoring, versionLabel, type Active, type Model } from "./model";

export type PreviewLine = {
  lineKey: string;
  name: string;
  segmentUsed: string;
  before: { appId: string; name: string; match: number }[];
  after: { appId: string; name: string; match: number }[];
  topChanged: boolean;
};
export type Accuracy = { labelled: number; fitsInTop5: number; fits: number; doesntOutTop5: number; doesnt: number };
export type Preview = { org: { id: string; name: string }; activeLabel: string; lines: PreviewLine[]; changed: number; before: Accuracy; after: Accuracy };

const top = (l: V2Line, n = 5) => l.result.candidates.filter((c) => !c.inUse).slice(0, n).map((c) => ({ appId: c.appId, name: c.name, match: Math.round(c.match * 10) / 10 }));

function accuracy(lines: Map<string, string[]>, labels: { lineKey: string; appId: string; fits: boolean }[]): Accuracy {
  const a: Accuracy = { labelled: labels.length, fitsInTop5: 0, fits: 0, doesntOutTop5: 0, doesnt: 0 };
  for (const l of labels) {
    const top5 = lines.get(l.lineKey) ?? [];
    if (l.fits) {
      a.fits++;
      if (top5.includes(l.appId)) a.fitsInTop5++;
    } else {
      a.doesnt++;
      if (!top5.includes(l.appId)) a.doesntOutTop5++;
    }
  }
  return a;
}

/** `draft` applies to `segment`; every other segment keeps its active model (as a real run would). */
export async function previewModel(orgId: string, draft: { segment: string; model: Model }): Promise<Preview | null> {
  const active = await activeModels();
  const seed = seedModel();
  const labels = (await (await adminDb()).select().from(matchModelLabels).where(eq(matchModelLabels.orgId, orgId))).map((l) => ({ lineKey: l.lineKey, appId: l.appId, fits: l.fits }));
  const draftActive: Active[] = [...active.filter((a) => a.segment !== draft.segment), { segment: draft.segment, version: "draft" as const, model: draft.model }];
  const base = rulesFile().scoring_v2!;

  return withOrg(orgId, async (tx) => {
    const [org] = await tx.select().from(orgs).where(eq(orgs.id, orgId));
    if (!org) return null;
    const [latest] = await tx.select({ runId: statements.runId }).from(statements).orderBy(desc(statements.createdAt)).limit(1);
    if (!latest) return null;
    const rows = await tx.select().from(flags).where(eq(flags.runId, latest.runId));
    const stmts = await tx.select().from(statements).where(eq(statements.runId, latest.runId));
    const names = stmts.length ? await tx.select({ lineKey: statementLines.lineKey, name: statementLines.name }).from(statementLines).where(inArray(statementLines.statementId, stmts.map((s) => s.id))) : [];
    const asFlags = rows.map(
      (f) => ({ kind: f.statementKind, lineKey: f.lineKey, xeroAccountId: f.xeroAccountId, ruleId: f.ruleId, ruleVersion: f.ruleVersion, value: f.value, base: f.base, materiality: f.materiality, band: f.band, coverageGap: f.coverageGap, strength: f.strength, state: f.state, evidence: (f.evidence ?? {}) as Record<string, unknown>, cause: null, recommendations: [] }) as unknown as FlagOut,
    );
    const pl = stmts.find((s) => s.kind === "pl");
    const revenue = pl?.totals.revenue ?? 0;
    const months = pl?.periodFrom ? monthsBetween(pl.periodFrom, pl.periodTo) : 12;
    const detected = await tx.select({ appId: detectedApps.appId }).from(detectedApps).where(and(eq(detectedApps.orgId, orgId), eq(detectedApps.present, true)));
    const common = {
      flags: asFlags,
      lines: names,
      inUse: detected.map((d) => d.appId),
      markets: org.markets,
      industry: org.industry,
      annualRevenue: months > 0 ? (revenue * 12) / months : revenue,
      headcount: null,
      today: new Date().toISOString().slice(0, 10),
      scoring: base,
      pool: v2Apps(),
    };
    const before = rankFlagsV2({ ...common, models: { active, seed } });
    const after = rankFlagsV2({ ...common, models: { active: draftActive, seed } });
    const afterBy = new Map(after.map((a) => [a.line.lineKey, a]));
    const lines: PreviewLine[] = before.map((b) => {
      const a = afterBy.get(b.line.lineKey)!;
      const bt = top(b);
      const at = top(a);
      return { lineKey: b.line.lineKey, name: b.line.name, segmentUsed: a.model, before: bt, after: at, topChanged: bt[0]?.appId !== at[0]?.appId };
    });
    const topsOf = (xs: V2Line[]) => new Map(xs.map((x) => [x.line.lineKey, top(x).map((c) => c.appId)]));
    const activeForDefault = resolveModel(active, { statement: "pl", annualRevenue: common.annualRevenue, industry: org.industry }, seed);
    return {
      org: { id: org.id, name: org.name },
      activeLabel: versionLabel(activeForDefault),
      lines,
      changed: lines.filter((l) => l.topChanged).length,
      before: accuracy(topsOf(before), labels),
      after: accuracy(topsOf(after), labels),
    };
  });
}

export { toScoring };
