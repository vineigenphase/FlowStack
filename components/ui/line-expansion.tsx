/**
 * App UI (brief 23 Dec 2026): a statement row opened in place. Why we flagged it with the Xero evidence, "Is this
 * right?", what matters most (Best fit and the four priorities), the top 3 options with See more and "We've started
 * using it", All N apps, and Ask up to 3 vendors for a quote. Server-rendered from lineView: the client gets match
 * (0-100), factor levels (0-3) and the served £ figures only, never weights or value constants.
 */
import Link from "next/link";
import { lineView } from "@/lib/read/views";
import { guestAnswers } from "@/lib/demo";
import { FeedbackButtons } from "@/components/feedback-buttons";
import { PostButton } from "@/components/post-button";
import { QuoteForm } from "@/components/quote-form";
import { isPriority, PRIORITIES, rankByPriority, type Priority } from "@/lib/rank/priority";
import { priorityInputs } from "@/lib/rank/priority-data";
import { orgQuotes, situationFor } from "@/lib/quotes";
import { apps as catalogApps } from "@/lib/catalog/load";
import { gbp, gbpValue, hoursMonth, pct } from "@/lib/ui/format";
import { AppLogo } from "@/components/ui/atoms";
import { PanelShell } from "@/components/ui/panel-shell";

type Evidence = {
  base_label?: string;
  switch_option?: { app: string; match: number; in_use_match: number; reason: string };
  one_off?: { month: string; share: number; note: string };
  manual_journals?: { count_12m: number; recurring: boolean };
  automated_by?: { name: string };
  trend?: { key: string; latest: number | null; three_months_ago: number | null; formula: string };
};

export async function LineExpansion(props: { org: string; lineKey: string; here: string; pri?: string; more?: boolean; quote?: boolean; guestId: string | null }) {
  const { org, lineKey, here, guestId } = props;
  const l = await lineView(org, lineKey);
  if (!l) return null;
  const mine = guestId ? (await guestAnswers(guestId)).get(l.flagId) : undefined;
  if (mine?.state) l.state = mine.state as typeof l.state;
  const ev = l.evidence as Evidence;
  const priority: Priority | null = isPriority(props.pri) ? props.pri : null;
  const ranked = priority ? rankByPriority(await priorityInputs(l.recommendations.map((r) => ({ appId: r.app.id, name: r.app.name, match: r.match }))), priority) : null;
  const recs = ranked ? ranked.map((x) => ({ ...l.recommendations.find((r) => r.app.id === x.appId)!, p: x })) : l.recommendations.map((r) => ({ ...r, p: null }));
  const shown = props.more ? recs : recs.slice(0, 3);
  const quoteApps = l.recommendations.filter((r) => !r.inUse).map((r) => ({ id: r.app.id, name: r.app.name }));
  const [quotes, situation] = await Promise.all([orgQuotes(org, l.key), quoteApps.length && props.quote ? situationFor(org, {}) : null]);
  const q = (extra: Record<string, string | undefined>) => {
    const u = new URLSearchParams({ open: l.key });
    for (const [k, v] of Object.entries({ pri: priority ?? undefined, ...extra })) if (v) u.set(k, v);
    return `${here}?${u.toString()}#line-${encodeURIComponent(l.key)}`;
  };
  const appHref = (id: string) => q({ app: id });

  return (
    <div className="xp" id={`xp-${l.key}`}>
      <p className="why">
        <b>Why we flagged it.</b> {l.cause ?? "This line stands out against the size of your business."}{" "}
        {ev.base_label ? <span className="mut">It is {pct(l.materiality)} of {ev.base_label.toLowerCase()} ({gbp(l.value)}).</span> : null}
      </p>
      {ev.one_off ? <p className="ev">{ev.one_off.note}</p> : null}
      {ev.manual_journals ? (
        <p className="ev">
          <span className="evi">Xero</span>
          {ev.manual_journals.count_12m} manual journal{ev.manual_journals.count_12m === 1 ? "" : "s"} posted to this account in the last 12 months
          {ev.manual_journals.recurring ? ", some of them the same entry every month" : ""}.
          {l.manualHoursMonth ? <> About {hoursMonth(l.manualHoursMonth)} of work by hand.</> : null}
        </p>
      ) : l.manualHoursMonth ? (
        <p className="ev">About {hoursMonth(l.manualHoursMonth)} of work by hand on this line today.</p>
      ) : null}
      {ev.automated_by ? <p className="ev">Already handled by {ev.automated_by.name}: it posts most of these journals.</p> : null}
      {ev.trend ? (
        <p className="ev">
          Now <b className="fig">{ev.trend.latest ?? "–"}</b>, three months ago <span className="fig">{ev.trend.three_months_ago ?? "–"}</span>. Worked out as {ev.trend.formula}.
        </p>
      ) : null}
      {l.state === "queued" ? <p className="ev">We can&apos;t tell what this account is for yet, so a person on our team is checking it. Nothing is recommended until then.</p> : null}
      {ev.switch_option ? (
        <p className="ev">
          Another app scores higher here than the one you use ({ev.switch_option.match}% vs {ev.switch_option.in_use_match}%): {ev.switch_option.reason}.
        </p>
      ) : null}

      {l.ruleId && ["flagged", "covered", "marked_fine", "snoozed", "queued"].includes(l.state) ? (
        <FeedbackButtons flagId={l.flagId} state={l.state} apps={catalogApps().map((a) => ({ id: a.id, name: a.name })).sort((a, b) => a.name.localeCompare(b.name))} />
      ) : null}

      {l.recommendations.length ? (
        <>
          <nav className="rk" aria-label="What matters most">
            <Link href={q({ pri: undefined })} aria-current={!priority ? "page" : undefined} scroll={false}>
              Best fit
            </Link>
            {(Object.keys(PRIORITIES) as Priority[]).map((k) => (
              <Link key={k} href={q({ pri: k })} aria-current={priority === k ? "page" : undefined} scroll={false}>
                {PRIORITIES[k].label}
              </Link>
            ))}
          </nav>
          {shown.map((r, i) => (
            <div className="op" key={r.app.id}>
              <AppLogo name={r.app.name} id={r.app.id} />
              <span className="n">
                <b>{r.app.name}</b>
                {r.inUse ? <span className="stt cov">You use this</span> : r.kind === "change" ? <span className="stt">Change</span> : null}
                {r.app.sample ? <span className="stt smp">draft entry</span> : null}
                <small>{r.p ? r.p.why : r.reason}</small>
              </span>
              <span className="fig r">
                <span className="k">{r.p ? PRIORITIES[priority!].label : "Match"}</span>
                {r.p ? r.p.score : Math.round(r.match)}%
              </span>
              <span className="fig r">
                <span className="k">Saves</span>
                {r.value.hoursSavedMonth !== null ? hoursMonth(r.value.hoursSavedMonth) : "–"}
              </span>
              <span className="fig r sv">
                <span className="k">£ / year</span>
                {r.value.netValueYear !== null ? gbpValue(r.value.netValueYear) : "–"}
              </span>
              <span className="fig r">
                <span className="k">To run</span>
                {r.value.appCostYear === null ? "Not published" : r.value.appCostYear === 0 ? "Free plan" : `${gbpValue(r.value.appCostYear)}/yr`}
              </span>
              <span className="btns">
                <Link className="btn sm" href={appHref(r.app.id)} scroll={false}>
                  See more
                </Link>
                {r.inUse || guestId ? null : (
                  <PostButton url={`/api/orgs/${org}/installs`} payload={{ appId: r.app.id, lineKey: l.key }} label="We've started using it" done="Saved. We'll check it at day 7, 30 and 90." />
                )}
                {i === 0 && r.value.netValueYear !== null && !r.value.priceKnown ? <span className="mut">Value before the app&apos;s cost (price not published).</span> : null}
              </span>
            </div>
          ))}
          <div className="xpf">
            {recs.length > 3 ? (
              props.more ? (
                <Link className="all" href={q({})} scroll={false}>
                  Show the top 3
                </Link>
              ) : (
                <Link className="all" href={q({ more: "1" })} scroll={false}>
                  All {recs.length} apps →
                </Link>
              )
            ) : null}
            {quoteApps.length && !guestId ? (
              <Link className="btn sm" href={q({ quote: "1" })} scroll={false}>
                Ask up to 3 vendors for a quote
              </Link>
            ) : null}
            <span className="mut">Nobody can pay to rank higher.</span>
          </div>
        </>
      ) : null}

      {props.quote && quoteApps.length && !guestId && situation ? (
        <PanelShell label="Ask up to 3 vendors for a quote" closeHref={q({})}>
          <div className="pn-h">
            <div className="pn-t">
              <h2>Ask up to 3 vendors for a quote</h2>
              <div className="pn-tags">
                <span className="mut">For {l.name}</span>
              </div>
            </div>
            <Link className="pn-x" href={q({})} scroll={false} aria-label="Close">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </Link>
          </div>
          <div className="pn-b">
            <section>
              <p>We send your situation (size, sites, apps you keep), never your ledger. Replies land here, side by side.</p>
              <QuoteForm org={org} lineKey={l.key} apps={quoteApps} situation={situation} />
            </section>
          </div>
        </PanelShell>
      ) : null}
      {quotes.length ? (
        <div className="wa">
          <h3>Quotes</h3>
          {quotes.map((qq) => (
            <p key={qq.id}>
              Asked {qq.createdAt.toISOString().slice(0, 10)} · {qq.sentAt ? `sent ${qq.sentAt.toISOString().slice(0, 10)}` : "with our team, not sent yet"}:{" "}
              {qq.vendors.map((v) => `${v.name}: ${v.reply ? v.reply.priceText : "no reply yet"}`).join(" · ")}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
