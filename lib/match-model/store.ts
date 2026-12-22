/**
 * Value engine §0b: the match_models table (owner connection only). Server only.
 * Drafts are edited by an admin and previewed; activating one retires the segment's previous active model.
 * Until a model is active for a segment, the seed (catalog/rules.yaml → scoring_v2) applies.
 */
import { and, desc, eq, max } from "drizzle-orm";
import { matchModels } from "@/db/schema";
import { adminDb, type Db } from "@/lib/db/client";
import { rulesFile } from "@/lib/catalog/load";
import { audit } from "@/lib/audit";
import { isSegment, modelFromScoring, ModelError, validateModel, type Active, type Model } from "./model";

export type ModelRow = typeof matchModels.$inferSelect;

export function seedModel(): Active {
  const s = rulesFile().scoring_v2;
  if (!s) throw new Error("catalog/rules.yaml has no scoring_v2");
  return { segment: "default", version: "seed", model: modelFromScoring(s) };
}

export async function activeModels(db?: Db): Promise<Active[]> {
  const d = db ?? (await adminDb());
  const rows = await d.select().from(matchModels).where(eq(matchModels.status, "active"));
  return rows.map((r) => ({ segment: r.segment, version: r.version, model: validateModel({ weights: r.weights, subWeights: r.subWeights }) }));
}

export async function listModels(db?: Db): Promise<ModelRow[]> {
  const d = db ?? (await adminDb());
  return d.select().from(matchModels).orderBy(matchModels.segment, desc(matchModels.version));
}

export async function getModel(id: string, db?: Db): Promise<ModelRow | null> {
  const d = db ?? (await adminDb());
  const [r] = await d.select().from(matchModels).where(eq(matchModels.id, id));
  return r ?? null;
}

/** A new draft. Rejects weights that don't obey the rules (model.ts validateModel). */
export async function createDraft(input: { segment: string; model: { weights: unknown; subWeights: unknown }; notes?: string | null; by: string | null }, db?: Db): Promise<ModelRow> {
  if (!isSegment(input.segment)) throw new ModelError(`Unknown segment: ${input.segment}`);
  const m = validateModel(input.model);
  const d = db ?? (await adminDb());
  return d.transaction(async (tx) => {
    const [mx] = await tx.select({ v: max(matchModels.version) }).from(matchModels).where(eq(matchModels.segment, input.segment));
    const [row] = await tx
      .insert(matchModels)
      .values({ segment: input.segment, version: (mx?.v ?? 0) + 1, weights: m.weights, subWeights: m.subWeights, status: "draft", createdBy: input.by, notes: input.notes ?? null })
      .returning();
    await audit({ actor: input.by ? `admin:${input.by}` : "system", action: "match_model.draft_created", detail: { id: row!.id, segment: row!.segment, version: row!.version } }, tx);
    return row!;
  });
}

export async function updateDraft(id: string, model: { weights: unknown; subWeights: unknown }, notes: string | null, by: string | null, db?: Db): Promise<ModelRow> {
  const m = validateModel(model);
  const d = db ?? (await adminDb());
  const [row] = await d
    .update(matchModels)
    .set({ weights: m.weights, subWeights: m.subWeights, notes })
    .where(and(eq(matchModels.id, id), eq(matchModels.status, "draft")))
    .returning();
  if (!row) throw new ModelError("Only a draft can be edited");
  await audit({ actor: by ? `admin:${by}` : "system", action: "match_model.draft_updated", detail: { id, segment: row.segment, version: row.version } }, d);
  return row;
}

/** Activate a draft (or a retired version, to roll back). Retires the segment's current active model. */
export async function activate(id: string, by: string | null, db?: Db): Promise<ModelRow> {
  const d = db ?? (await adminDb());
  return d.transaction(async (tx) => {
    const [row] = await tx.select().from(matchModels).where(eq(matchModels.id, id));
    if (!row) throw new ModelError("No such model");
    if (row.status === "active") return row;
    validateModel({ weights: row.weights, subWeights: row.subWeights });
    const [prev] = await tx.update(matchModels).set({ status: "retired" }).where(and(eq(matchModels.segment, row.segment), eq(matchModels.status, "active"))).returning({ version: matchModels.version });
    const [out] = await tx.update(matchModels).set({ status: "active", activatedAt: new Date() }).where(eq(matchModels.id, id)).returning();
    await audit({ actor: by ? `admin:${by}` : "system", action: "match_model.activated", detail: { id, segment: row.segment, version: row.version, retired: prev?.version ?? null } }, tx);
    return out!;
  });
}

/** Retire the active model of a segment without a replacement (the next most general one then applies). */
export async function retire(id: string, by: string | null, db?: Db): Promise<void> {
  const d = db ?? (await adminDb());
  const [row] = await d.update(matchModels).set({ status: "retired" }).where(and(eq(matchModels.id, id), eq(matchModels.status, "active"))).returning();
  if (row) await audit({ actor: by ? `admin:${by}` : "system", action: "match_model.retired", detail: { id, segment: row.segment, version: row.version } }, d);
}

/** First run: store the seed as version 1 of "default", active. No-op when a default model exists. */
export async function seedDefault(by: string | null, db?: Db): Promise<ModelRow | null> {
  const d = db ?? (await adminDb());
  const [any] = await d.select({ id: matchModels.id }).from(matchModels).where(eq(matchModels.segment, "default")).limit(1);
  if (any) return null;
  const row = await createDraft({ segment: "default", model: seedModel().model, notes: "Seeded from catalog/rules.yaml scoring_v2", by }, d);
  return activate(row.id, by, d);
}

export type { Model };
