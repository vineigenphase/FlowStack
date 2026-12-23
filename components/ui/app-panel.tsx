/**
 * App UI (brief 23 Dec 2026): the app panel. Opens over any page from ?app=id. Match, factor levels (0-3) and the
 * served £ figures for the open line; published facts with their source; verified review scores. The full dossier
 * stays at /apps/[id].
 */
import Link from "next/link";
import { getApp } from "@/lib/catalog/directory";
import { appCategories } from "@/lib/catalog/load";
import { lineView } from "@/lib/read/views";
import { factText } from "@/lib/ui/facts";
import { publicReviews, SCORE_LABELS } from "@/lib/reviews";
import { FACTOR_LABEL, gbpValue, hoursMonth, LEVEL_LABEL } from "@/lib/ui/format";
import { AppLogo } from "@/components/ui/atoms";
import { PanelShell } from "@/components/ui/panel-shell";

const LINK: Record<string, string> = { native: "Direct", via_app: "Through another app", csv: "CSV import (by hand)" };
const SHOW = ["price_from_gbp", "price_model", "setup_fee", "min_term", "notice_period", "posts_to_xero_as", "security_certs", "data_location", "days_to_go_live", "support_hours"];

export async function AppPanelSlot({ org, appId, closeHref, lineKey }: { org: string; appId?: string; closeHref: string; lineKey?: string | null }) {
  if (!appId) return null;
  const a = await getApp(appId);
  if (!a) return null;
  const line = lineKey ? await lineView(org, lineKey) : null;
  const rec = line?.recommendations.find((r) => r.app.id === a.id) ?? null;
  const rv = await publicReviews(a.id);
  const cats = new Map(appCategories().map((c) => [c.key, c.label]));
  const byField = new Map(a.facts.map((f) => [f.field as string, f]));
  const xero = a.integrations.find((i) => i.to === "xero");
  const others = a.integrations.filter((i) => i.to !== "xero").slice(0, 8);

  return (
    <PanelShell label={a.name} closeHref={closeHref}>
      <div className="pn-h">
        <AppLogo name={a.name} id={a.id} size="xl" />
        <div className="pn-t">
          <h2>{a.name}</h2>
          <div className="pn-tags">
            <span className="mut">{a.categories.map((c) => cats.get(c) ?? c).join(" · ")}</span>
            {rec?.inUse ? <span className="stt cov">You use this</span> : null}
            {a.sample ? <span className="stt smp">draft entry</span> : null}
          </div>
        </div>
        <Link className="pn-x" href={closeHref} scroll={false} aria-label="Close">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" />
          </svg>
        </Link>
      </div>
      {rec ? (
        <div className="pn-s">
          <div>
            <span>Match</span>
            <b className="fig">{Math.round(rec.match)}%</b>
          </div>
          <div>
            <span>Saves</span>
            <b className="fig">{rec.value.hoursSavedMonth !== null ? hoursMonth(rec.value.hoursSavedMonth) : "–"}</b>
          </div>
          <div>
            <span>£ a year</span>
            <b className="fig sv">{rec.value.netValueYear !== null ? gbpValue(rec.value.netValueYear) : "–"}</b>
          </div>
          <div>
            <span>To run</span>
            <b className="fig">{rec.value.appCostYear === null ? "Not published" : rec.value.appCostYear === 0 ? "Free" : `${gbpValue(rec.value.appCostYear)}/yr`}</b>
          </div>
        </div>
      ) : null}
      <div className="pn-b">
        {rec ? (
          <section>
            <h4>Why this match for {line!.name}</h4>
            <p>{rec.reason}</p>
            <div className="drv">
              {(Object.keys(FACTOR_LABEL) as (keyof typeof FACTOR_LABEL)[]).map((k) => {
                const lv = rec.factors[k];
                return (
                  <div key={k}>
                    <span>{FACTOR_LABEL[k]}</span>
                    <span className={`lvl ${lv === null || lv === undefined ? "lu" : `l${lv}`}`}>{lv === null || lv === undefined ? "Not published" : LEVEL_LABEL[lv]}</span>
                  </div>
                );
              })}
            </div>
            <p className="pn-note">Weighted by our matching model, tuned by a finance director. Nobody can pay to rank higher.</p>
          </section>
        ) : null}
        <section>
          <h4>Fit with Xero</h4>
          <div className="ch">
            <span>Connects to Xero</span>
            <i>{xero ? LINK[xero.kind] : "Not confirmed by us yet"}</i>
          </div>
          {others.map((o) => (
            <div className="ch" key={o.to}>
              <span>Works with {o.name}</span>
              <i>{LINK[o.kind]?.toLowerCase()}</i>
            </div>
          ))}
        </section>
        <section>
          <h4>Price, contract and security</h4>
          {SHOW.map((field) => {
            const f = byField.get(field);
            if (!f) return null;
            const known = f.state !== "missing";
            return (
              <div className="tr" key={field}>
                <span>{f.label}</span>
                {known ? <b>{factText(field, f.value)}</b> : <span className="mut">Not published · we&apos;re checking</span>}
              </div>
            );
          })}
          <p className="pn-note">Read from {a.name}&apos;s own website, with the source and date on the full page.</p>
        </section>
        <section>
          <h4>Reviews from businesses that pay for it</h4>
          {rv.averages ? (
            (Object.keys(SCORE_LABELS) as (keyof typeof SCORE_LABELS)[]).map((k) => (
              <div className="tr" key={k}>
                <span>{SCORE_LABELS[k]}</span>
                <b className="fig">{rv.averages![k]}/5</b>
              </div>
            ))
          ) : (
            <p>No verified reviews yet. Only businesses whose own Xero shows they pay for it can review it.</p>
          )}
        </section>
        <section className="lnks">
          <Link className="btn" href={`/apps/${a.id}`}>
            Full page: every fact and its source
          </Link>
          {a.website ? (
            <a className="btn gh" href={a.website} rel="noopener noreferrer" target="_blank">
              Vendor site
            </a>
          ) : null}
        </section>
      </div>
    </PanelShell>
  );
}
