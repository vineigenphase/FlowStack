import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { HttpError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { SiteHeader } from "@/components/site-header";
import { AdminSignIn } from "@/components/admin-sign-in";
import { adminDb } from "@/lib/db/client";
import { orgs, syncRuns } from "@/db/schema";
import { listModels, seedModel, type ModelRow } from "@/lib/match-model/store";
import { FACTORS, JOB_FIT_PARTS, QUALITY_PARTS, REVENUE_BANDS, STATEMENT_SEGMENTS, validateModel, type Model } from "@/lib/match-model/model";
import { previewModel } from "@/lib/match-model/preview";
import { INDUSTRIES } from "@/lib/orgs/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Match model · FlowStack" };

const LABEL: Record<string, string> = {
  line_size: "Line size",
  job_fit: "Job fit",
  quality: "Quality",
  price_fit: "Price fit",
  integration_fit: "Integration with their stack",
  category_match: "Category",
  function_match: "Xero functions",
  keyword_match: "Keywords",
  industry_fit: "Industry",
  rating_score: "Xero rating",
  volume_score: "Review volume",
};
const f3 = (n: number) => (Math.round(n * 1000) / 1000).toString();
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}% (${a} of ${b})` : "no answer key yet");

function Weights({ m }: { m: Model }) {
  return (
    <span className="small">
      {FACTORS.map((k) => `${LABEL[k]} ${f3(m.weights[k])}`).join(" · ")}
      <br />
      <span className="muted">
        Job fit: {JOB_FIT_PARTS.map((k) => `${LABEL[k]} ${f3(m.subWeights.job_fit[k])}`).join(" · ")}. Quality:{" "}
        {QUALITY_PARTS.map((k) => `${LABEL[k]} ${f3(m.subWeights.quality[k])}`).join(" · ")}.
      </span>
    </span>
  );
}

const asModel = (r: ModelRow): Model => validateModel({ weights: r.weights, subWeights: r.subWeights });

/**
 * Value engine §0b: the private match model. Admins only. The FD edits a draft, previews it against a business's
 * latest run and the answer key, then activates it (the previous version of that segment is retired). Server-rendered
 * with plain form posts to /api/admin/match-model: no model numbers reach the client bundle.
 */
export default async function MatchModelPage({ searchParams }: { searchParams: Promise<{ msg?: string; error?: string; edit?: string; preview?: string; org?: string }> }) {
  const q = await searchParams;
  try {
    await requireAdmin();
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return (
      <>
        <SiteHeader />
        <main className="wrap">
          <h1>Match model</h1>
          <AdminSignIn next="/admin/match-model" />
        </main>
      </>
    );
  }
  const rows = await listModels();
  const active = rows.filter((r) => r.status === "active");
  const drafts = rows.filter((r) => r.status === "draft");
  const retired = rows.filter((r) => r.status === "retired");
  const editing = q.edit ? rows.find((r) => r.id === q.edit && r.status === "draft") : undefined;
  const previewing = q.preview ? rows.find((r) => r.id === q.preview) : undefined;
  // Businesses with a refresh, newest first, to preview against.
  const db = await adminDb();
  const recent = await db.selectDistinct({ id: orgs.id, name: orgs.name, sample: orgs.sample, at: syncRuns.startedAt }).from(orgs).innerJoin(syncRuns, eq(syncRuns.orgId, orgs.id)).orderBy(desc(syncRuns.startedAt)).limit(50);
  const orgList = [...new Map(recent.map((o) => [o.id, o])).values()].slice(0, 15);
  const orgId = q.org && orgList.some((o) => o.id === q.org) ? q.org : orgList[0]?.id;
  const preview = previewing && orgId ? await previewModel(orgId, { segment: previewing.segment, model: asModel(previewing) }).catch(() => null) : null;
  const seed = seedModel().model;
  const segments = ["default", ...INDUSTRIES.map((i) => `industry:${i.key}`), ...REVENUE_BANDS.map((b) => `revenue:${b.key}`), ...STATEMENT_SEGMENTS.map((s) => `statement:${s}`)];

  return (
    <>
      <SiteHeader />
      <main className="wrap">
        <h1>Match model</h1>
        <p className="meta">
          Private: these numbers never reach a customer&apos;s browser. Customers see the match % and a Low / Fair / Good / Strong level per factor. A model
          applies to the most specific segment first (statement, then revenue band, then industry, then default). Changes apply from the next refresh, no
          deploy needed.
        </p>
        {q.msg ? <p className="note ok">{q.msg}</p> : null}
        {q.error ? <p className="note warn" role="alert">{q.error}</p> : null}

        <h2>Active</h2>
        {active.length ? (
          <table>
            <thead>
              <tr><th>Segment</th><th>Version</th><th>Weights</th><th>Since</th><th /></tr>
            </thead>
            <tbody>
              {active.map((r) => (
                <tr key={r.id}>
                  <td><code>{r.segment}</code></td>
                  <td className="num">v{r.version}</td>
                  <td><Weights m={asModel(r)} />{r.notes ? <div className="small muted">{r.notes}</div> : null}</td>
                  <td className="small">{r.activatedAt?.toISOString().slice(0, 10)}</td>
                  <td>
                    <form method="post" action="/api/admin/match-model">
                      <input type="hidden" name="action" value="create" />
                      <input type="hidden" name="segment" value={r.segment} />
                      <input type="hidden" name="from" value={r.id} />
                      <button className="link-btn" type="submit">New draft from this</button>
                    </form>
                    {r.segment !== "default" ? (
                      <form method="post" action="/api/admin/match-model">
                        <input type="hidden" name="action" value="retire" />
                        <input type="hidden" name="id" value={r.id} />
                        <button className="link-btn" type="submit">Retire</button>
                      </form>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <>
            <p>No model is active, so every refresh uses the seed from <code>catalog/rules.yaml → scoring_v2</code>:</p>
            <p><Weights m={seed} /></p>
            <form method="post" action="/api/admin/match-model">
              <input type="hidden" name="action" value="seed" />
              <button className="btn" type="submit">Store the seed as version 1 (active)</button>
            </form>
          </>
        )}

        <h2>Drafts</h2>
        {drafts.length ? (
          <ul className="plain">
            {drafts.map((r) => (
              <li key={r.id}>
                <code>{r.segment}</code> v{r.version} · <Link href={`/admin/match-model?edit=${r.id}&preview=${r.id}${orgId ? `&org=${orgId}` : ""}`}>Edit and preview</Link>
                {r.notes ? <span className="small muted"> · {r.notes}</span> : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">No drafts.</p>
        )}
        <form method="post" action="/api/admin/match-model" className="inline-form">
          <input type="hidden" name="action" value="create" />
          <label>
            New draft for{" "}
            <select name="segment" defaultValue="default">
              {segments.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </label>{" "}
          <span className="small muted">(starts from the seed)</span>{" "}
          <button className="btn" type="submit">Create</button>
        </form>

        {editing ? (
          <section className="card">
            <h2>Edit {editing.segment} v{editing.version}</h2>
            <form method="post" action="/api/admin/match-model">
              <input type="hidden" name="action" value="save" />
              <input type="hidden" name="id" value={editing.id} />
              {orgId ? <input type="hidden" name="org" value={orgId} /> : null}
              <fieldset>
                <legend>Factors (must add up to 1)</legend>
                {FACTORS.map((k) => (
                  <label key={k} className="block">
                    {LABEL[k]} <input name={`w.${k}`} type="number" min={0} max={1} step={0.001} defaultValue={(editing.weights as Record<string, number>)[k]} required />
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend>Inside job fit (must add up to 1)</legend>
                {JOB_FIT_PARTS.map((k) => (
                  <label key={k} className="block">
                    {LABEL[k]} <input name={`job_fit.${k}`} type="number" min={0} max={1} step={0.001} defaultValue={(editing.subWeights as Model["subWeights"]).job_fit[k]} required />
                  </label>
                ))}
              </fieldset>
              <fieldset>
                <legend>Inside quality (must add up to 1)</legend>
                {QUALITY_PARTS.map((k) => (
                  <label key={k} className="block">
                    {LABEL[k]} <input name={`quality.${k}`} type="number" min={0} max={1} step={0.001} defaultValue={(editing.subWeights as Model["subWeights"]).quality[k]} required />
                  </label>
                ))}
              </fieldset>
              <label className="block">
                Notes <input name="notes" type="text" maxLength={300} defaultValue={editing.notes ?? ""} />
              </label>
              <button className="btn" type="submit">Save and preview</button>
            </form>
            <form method="post" action="/api/admin/match-model">
              <input type="hidden" name="action" value="activate" />
              <input type="hidden" name="id" value={editing.id} />
              <button className="btn ghost" type="submit">Activate (retires the current {editing.segment} model)</button>
            </form>
          </section>
        ) : null}

        {previewing ? (
          <section>
            <h2>Preview: {previewing.segment} v{previewing.version} against what&apos;s active</h2>
            <nav className="chips" aria-label="Business">
              {orgList.map((o) => (
                <Link key={o.id} href={`/admin/match-model?preview=${previewing.id}${editing ? `&edit=${editing.id}` : ""}&org=${o.id}`} aria-current={o.id === orgId ? "page" : undefined}>
                  {o.name}{o.sample ? " (sample)" : ""}
                </Link>
              ))}
            </nav>
            {!preview ? (
              <p className="muted">No refresh to preview against.</p>
            ) : (
              <>
                <dl className="totals">
                  <div><dt>Top picks that change</dt><dd className="num">{preview.changed} of {preview.lines.length}</dd></div>
                  <div><dt>&quot;Fits&quot; in the top 5: now</dt><dd className="num">{pct(preview.before.fitsInTop5, preview.before.fits)}</dd></div>
                  <div><dt>&quot;Fits&quot; in the top 5: draft</dt><dd className="num">{pct(preview.after.fitsInTop5, preview.after.fits)}</dd></div>
                  <div><dt>&quot;Doesn&apos;t&quot; kept out: draft</dt><dd className="num">{pct(preview.after.doesntOutTop5, preview.after.doesnt)}</dd></div>
                </dl>
                <table>
                  <thead>
                    <tr><th>Line</th><th>Now (top 5)</th><th>Draft (top 5)</th></tr>
                  </thead>
                  <tbody>
                    {preview.lines.map((l) => (
                      <tr key={l.lineKey} className={l.topChanged ? "needs-person" : undefined}>
                        <td>{l.name}<div className="small muted"><code>{l.segmentUsed}</code></div></td>
                        <td className="small">{l.before.map((a) => `${a.name} ${a.match}`).join(" · ")}</td>
                        <td className="small">
                          <ol>
                            {l.after.map((a) => (
                              <li key={a.appId}>
                                {a.name} <span className="num">{a.match}</span>{" "}
                                {(["yes", "no"] as const).map((v) => (
                                  <form key={v} method="post" action="/api/admin/match-model" style={{ display: "inline" }}>
                                    <input type="hidden" name="action" value="label" />
                                    <input type="hidden" name="org" value={preview.org.id} />
                                    <input type="hidden" name="preview" value={previewing.id} />
                                    <input type="hidden" name="lineKey" value={l.lineKey} />
                                    <input type="hidden" name="appId" value={a.appId} />
                                    <input type="hidden" name="fits" value={v} />
                                    <button className="link-btn" type="submit">{v === "yes" ? "Fits" : "Doesn't"}</button>
                                  </form>
                                ))}
                              </li>
                            ))}
                          </ol>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}
          </section>
        ) : null}

        {retired.length ? (
          <details>
            <summary>Retired versions ({retired.length})</summary>
            <ul className="plain">
              {retired.map((r) => (
                <li key={r.id}>
                  <code>{r.segment}</code> v{r.version} <Weights m={asModel(r)} />
                  <form method="post" action="/api/admin/match-model" style={{ display: "inline" }}>
                    <input type="hidden" name="action" value="activate" />
                    <input type="hidden" name="id" value={r.id} />
                    <button className="link-btn" type="submit">Roll back to this</button>
                  </form>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </main>
    </>
  );
}
