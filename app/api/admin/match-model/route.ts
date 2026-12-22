/**
 * Value engine §0b: the match-model admin forms (plain HTML form posts, no client code, so no model numbers in the
 * browser bundle). Admins only (requireAdmin: is_admin AND ADMIN_EMAILS, fresh admin session). Redirects back to
 * /admin/match-model with a message. Every change is audited in lib/match-model/store.ts.
 */
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { HttpError } from "@/lib/api";
import { activate, createDraft, getModel, retire, seedDefault, seedModel, updateDraft } from "@/lib/match-model/store";
import { ModelError, JOB_FIT_PARTS, QUALITY_PARTS, FACTORS } from "@/lib/match-model/model";
import { adminDb } from "@/lib/db/client";
import { matchModelLabels } from "@/db/schema";
import { log } from "@/lib/log";

export const dynamic = "force-dynamic";

const num = (f: FormData, k: string) => {
  const v = Number(String(f.get(k) ?? "").trim());
  if (!Number.isFinite(v)) throw new ModelError(`${k} must be a number`);
  return v;
};

function modelFrom(f: FormData) {
  return {
    weights: Object.fromEntries(FACTORS.map((k) => [k, num(f, `w.${k}`)])),
    subWeights: {
      job_fit: Object.fromEntries(JOB_FIT_PARTS.map((k) => [k, num(f, `job_fit.${k}`)])),
      quality: Object.fromEntries(QUALITY_PARTS.map((k) => [k, num(f, `quality.${k}`)])),
    },
  };
}

const Id = z.string().uuid();
const back = (req: Request, q: Record<string, string>) => Response.redirect(new URL(`/admin/match-model?${new URLSearchParams(q)}`, req.url), 303);

export async function POST(req: Request) {
  let admin: { userId: string };
  try {
    admin = await requireAdmin();
  } catch (e) {
    if (e instanceof HttpError) return new Response("Not found", { status: 404 });
    throw e;
  }
  const f = await req.formData();
  const action = String(f.get("action") ?? "");
  const keep: Record<string, string> = {};
  for (const k of ["org", "preview"]) if (f.get(k)) keep[k] = String(f.get(k));
  try {
    switch (action) {
      case "seed": {
        const r = await seedDefault(admin.userId);
        return back(req, { msg: r ? "Seeded version 1 of the default model from rules.yaml and made it active." : "A default model already exists." });
      }
      case "create": {
        const segment = String(f.get("segment") ?? "default");
        const from = f.get("from") ? await getModel(Id.parse(f.get("from"))) : null;
        const model = from ? { weights: from.weights, subWeights: from.subWeights } : seedModel().model;
        const row = await createDraft({ segment, model, notes: String(f.get("notes") ?? "") || null, by: admin.userId });
        return back(req, { msg: `Draft ${row.segment} v${row.version} created.`, edit: row.id });
      }
      case "save": {
        const id = Id.parse(f.get("id"));
        const row = await updateDraft(id, modelFrom(f), String(f.get("notes") ?? "") || null, admin.userId);
        return back(req, { ...keep, msg: `Draft ${row.segment} v${row.version} saved.`, edit: id, preview: id });
      }
      case "activate": {
        const row = await activate(Id.parse(f.get("id")), admin.userId);
        return back(req, { msg: `${row.segment} v${row.version} is now active. It applies from the next refresh.` });
      }
      case "retire": {
        await retire(Id.parse(f.get("id")), admin.userId);
        return back(req, { msg: "Retired. The next most general model applies from the next refresh." });
      }
      case "label": {
        const org = Id.parse(f.get("org"));
        const lineKey = z.string().min(1).max(200).parse(f.get("lineKey"));
        const appId = z.string().min(1).max(200).parse(f.get("appId"));
        const fits = f.get("fits") === "yes";
        const db = await adminDb();
        await db
          .insert(matchModelLabels)
          .values({ orgId: org, lineKey, appId, fits, createdBy: admin.userId })
          .onConflictDoUpdate({ target: [matchModelLabels.orgId, matchModelLabels.lineKey, matchModelLabels.appId], set: { fits, createdBy: admin.userId, createdAt: new Date() } });
        return back(req, { ...keep, msg: "Answer key updated." });
      }
      default:
        return back(req, { error: "Unknown action" });
    }
  } catch (e) {
    if (e instanceof ModelError || e instanceof z.ZodError) return back(req, { ...keep, error: e instanceof ModelError ? e.message : "Invalid form" });
    log.error({ err: e, action }, "match model admin action failed");
    return back(req, { ...keep, error: "Something went wrong. Nothing was changed." });
  }
}
