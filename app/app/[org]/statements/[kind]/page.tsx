import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOrgReader } from "@/lib/auth/session";
import { kpiView, statementView, trendLinesView } from "@/lib/read/views";
import { planOf, canSee, redirectIfTrialEnded } from "@/lib/plan";
import { devToolsOn, needsPersonLines } from "@/lib/dev/tools";
import { day, gbp, gbpValue, hoursMonth, pct } from "@/lib/ui/format";
import { AppLogo, LockIcon, StatusChip } from "@/components/ui/atoms";
import { LineExpansion } from "@/components/ui/line-expansion";
import { AppPanelSlot } from "@/components/ui/app-panel";

export const dynamic = "force-dynamic";

/**
 * App UI (brief 23 Dec 2026): one Financial statements page with P&L, Balance sheet, Cash flow and KPIs tabs.
 * A row opens in place (?open=lineKey, server-rendered); ?app=id opens the app panel over it. On the free trial only
 * KPIs are open: the other tabs carry a lock and the server sends counts only.
 */
type Kind = "pl" | "bs" | "cf" | "kpi";
const TABS: [Kind, string][] = [["pl", "Profit and loss"], ["bs", "Balance sheet"], ["cf", "Cash flow"], ["kpi", "KPIs"]];
const TOTALS: Record<string, [string, string][]> = {
  pl: [["revenue", "Revenue"], ["total_costs", "Total costs"], ["net_profit", "Net profit"]],
  bs: [["total_assets", "Total assets"], ["total_liabilities", "Total liabilities"], ["total_equity", "Total equity"]],
  cf: [["cfo", "Net cash from operating"], ["cfi", "Net cash from investing"], ["cff", "Net cash from financing"], ["net_change", "Net change in cash"]],
};
type Line = {
  key: string;
  code: string | null;
  name: string;
  value: number;
  share: number | null;
  state: string;
  flagId: string | null;
  topApp: { id: string; name: string; match: number; inUse: boolean } | null;
  savesMonth: number | null;
  netValueYear: number | null;
  handledBy: string | null;
  latest?: number | null;
};
type SP = { open?: string; pri?: string; more?: string; quote?: string; app?: string; rail?: string };

export default async function StatementPage({ params, searchParams }: { params: Promise<{ org: string; kind: string }>; searchParams: Promise<SP> }) {
  const { org, kind: k } = await params;
  const sp = await searchParams;
  if (!TABS.some(([t]) => t === k)) notFound();
  const kind = k as Kind;
  let guestId: string | null = null;
  try {
    guestId = (await requireOrgReader(org)).guestId;
  } catch {
    return null;
  }
  await redirectIfTrialEnded(org);
  const plan = await planOf(org);
  const here = `/app/${org}/statements/${kind}`;
  const tabs = (
    <nav className="tabs2" aria-label="Statements">
      {TABS.map(([t, label]) => (
        <Link key={t} href={`/app/${org}/statements/${t}`} aria-current={t === kind ? "page" : undefined}>
          {label}
          {t !== "kpi" && !canSee(plan, t) ? (
            <span title="Not on the free trial">
              <LockIcon size={13} />
              <span className="sr-only"> (locked on the free trial)</span>
            </span>
          ) : null}
        </Link>
      ))}
    </nav>
  );
  const head = (sub: React.ReactNode) => (
    <div className="ph">
      <div>
        <h1>Financial statements</h1>
        <p className="sub">{sub}</p>
      </div>
    </div>
  );

  let lines: Line[] = [];
  let sections: { key: string; label: string; lines: Line[] }[] = [];
  let lede: React.ReactNode = null;
  let footer: React.ReactNode = null;
  let sub: React.ReactNode = "Every line from Xero, checked against how a business your size usually runs it.";

  if (kind === "kpi") {
    const [t, kp] = await Promise.all([trendLinesView(org), kpiView(org)]);
    if (!t) return <Empty head={head(sub)} tabs={tabs} />;
    lines = t;
    sections = [{ key: "trend", label: "12-month trends", lines: t }];
    const kv = kp as (Record<string, unknown> & { period?: { from: string | null; to: string } }) | null;
    if (kv?.period?.to) sub = <>Trends over the 12 months to {day(kv.period.to)}</>;
  } else {
    const v = await statementView(org, kind);
    if (!v) return <Empty head={head(sub)} tabs={tabs} />;
    if (v.locked) return <Locked org={org} head={head(sub)} tabs={tabs} label={v.label} lines={v.lines} netMoreYear={v.netMoreYear} />;
    sections = v.sections as typeof sections;
    lines = sections.flatMap((s) => s.lines);
    sub = v.period.from ? <>{day(v.period.from)} to {day(v.period.to)}{v.base.value ? <> · shares are of {v.base.label.toLowerCase()} ({gbp(v.base.value)})</> : null}</> : <>As at {day(v.period.to)}</>;
    const totals = v.totals as Record<string, number>;
    footer = (
      <>
        {TOTALS[kind]!.filter(([t]) => t in totals).map(([t, label], i, all) => (
          <div key={t} className={`rg row ${i === all.length - 1 ? "sub2" : "tot"}`}>
            <span />
            <span>{label}</span>
            <span className="fig r">{gbp(totals[t]!)}</span>
            <span />
            <span />
            <span />
            <span />
            <span />
          </div>
        ))}
      </>
    );
    if (kind === "cf") {
      lede = v.reconciled ? (
        <p className="note2">Worked out from your balance sheet and profit. It ties back to the change in your bank balance.</p>
      ) : (
        <p className="note2">{v.message}. We&apos;re checking it, and lines below aren&apos;t flagged until it ties back.</p>
      );
    }
  }

  const flagged = lines.filter((l) => l.state === "flagged");
  const worth = flagged.reduce((t, l) => t + (l.netValueYear ?? 0), 0);
  const needs = (await devToolsOn()) ? await needsPersonLines(org) : null;
  const open = sp.open && lines.some((l) => l.key === sp.open && l.flagId && l.state !== "fine") ? sp.open : null;
  const rowHref = (key: string) => (open === key ? `${here}#line-${encodeURIComponent(key)}` : `${here}?open=${encodeURIComponent(key)}#line-${encodeURIComponent(key)}`);

  // Recommendations rail: the top app per flagged line, sorted three ways (server-side; ?rail=).
  const railBy = sp.rail === "time" || sp.rail === "value" ? sp.rail : "match";
  const rail = flagged
    .filter((l) => l.topApp && !l.topApp.inUse)
    .sort((a, b) => (railBy === "time" ? (b.savesMonth ?? 0) - (a.savesMonth ?? 0) : railBy === "value" ? (b.netValueYear ?? 0) - (a.netValueYear ?? 0) : b.topApp!.match - a.topApp!.match))
    .slice(0, 6);

  return (
    <div className="w view">
      <div className="sheet">
        {head(sub)}
        {tabs}
        <p className="lede">
          {flagged.length ? (
            <>
              <b>{flagged.length}</b> line{flagged.length === 1 ? "" : "s"} worth a look
              {worth > 0 ? (
                <>
                  , worth about <b className="g">{gbpValue(worth)}</b> a year after the apps&apos; costs
                </>
              ) : null}
              . Open a line to see why, and the apps that fit.
            </>
          ) : (
            <>Nothing here needs a look right now.</>
          )}
        </p>
        {lede}
        <div className="lay">
          <div className="ldg" role="region" aria-label="Statement lines" tabIndex={0}>
            <div>
              <div className="rg h" aria-hidden="true">
                <span>Code</span>
                <span>Account</span>
                <span className="r">{kind === "kpi" ? "Now" : "Amount"}</span>
                <span />
                <span>Status · top app</span>
                <span className="r">Saves</span>
                <span className="r">£ / year</span>
                <span />
              </div>
              {sections.map((sec) => (
                <section key={sec.key} aria-label={sec.label}>
                  <h2 className="st-s">{sec.label}</h2>
                  {sec.lines.map((l) => {
                    const openable = Boolean(l.flagId && l.state !== "fine");
                    const person = needs !== null && (l.state === "queued" || needs.has(l.key));
                    const cells = (
                      <>
                        <span className="c fig">{l.code ?? ""}</span>
                        <span>
                          {l.name}
                          {person ? <span className="stt chk">Needs a person</span> : null}
                          {l.share !== null && l.share >= 0.01 ? <span className="mut fig"> {pct(l.share)}</span> : null}
                        </span>
                        <span className="fig r">{kind === "kpi" ? (l.latest ?? "–") : gbp(l.value)}</span>
                        <span />
                        <span className={l.topApp && l.state === "flagged" ? "ap" : "ap m"}>
                          {l.state === "flagged" && l.topApp ? (
                            <>
                              <AppLogo name={l.topApp.name} id={l.topApp.id} size="s" />
                              <span>{l.topApp.name}</span>
                            </>
                          ) : l.state === "covered" && (l.handledBy || l.topApp) ? (
                            <>
                              <StatusChip state="covered" short />
                              <span>{l.handledBy ?? l.topApp!.name}</span>
                            </>
                          ) : l.state === "fine" ? (
                            ""
                          ) : (
                            <StatusChip state={l.state} short />
                          )}
                        </span>
                        <span className="fig r">{l.savesMonth ? hoursMonth(l.savesMonth) : ""}</span>
                        <span className="fig r sv">{l.netValueYear ? gbpValue(l.netValueYear) : ""}</span>
                        <span>{openable ? <span className="pm" aria-hidden="true" /> : null}</span>
                      </>
                    );
                    return (
                      <div key={l.key} id={`line-${l.key}`}>
                        {openable ? (
                          <Link className={`rg row${open === l.key ? " open" : ""}`} href={rowHref(l.key)} aria-expanded={open === l.key} scroll={false}>
                            {cells}
                          </Link>
                        ) : (
                          <div className="rg row">{cells}</div>
                        )}
                        {open === l.key ? (
                          <LineExpansion org={org} lineKey={l.key} here={here} pri={sp.pri} more={sp.more === "1"} quote={sp.quote === "1"} guestId={guestId} />
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              ))}
              {footer}
            </div>
          </div>
          <aside className="rail" aria-label="Top recommendations">
            <h3>Top recommendations</h3>
            <nav className="rk" aria-label="Sort recommendations">
              {(
                [
                  ["match", "Best match"],
                  ["time", "Time saved"],
                  ["value", "£ saved"],
                ] as const
              ).map(([r, label]) => (
                <Link key={r} href={`${here}?${new URLSearchParams({ ...(open ? { open } : {}), ...(r === "match" ? {} : { rail: r }) }).toString()}`} aria-current={railBy === r ? "page" : undefined} scroll={false}>
                  {label}
                </Link>
              ))}
            </nav>
            {rail.length ? (
              rail.map((l) => (
                <Link key={l.key} className="ri" href={`${here}?open=${encodeURIComponent(l.key)}#line-${encodeURIComponent(l.key)}`} scroll={false}>
                  <AppLogo name={l.topApp!.name} id={l.topApp!.id} />
                  <span>
                    <b>{l.topApp!.name}</b>
                    <small>{l.name}</small>
                  </span>
                  <span className="fig">{railBy === "time" ? (l.savesMonth ? hoursMonth(l.savesMonth) : "–") : railBy === "value" ? (l.netValueYear ? gbpValue(l.netValueYear) : "–") : `${l.topApp!.match}%`}</span>
                </Link>
              ))
            ) : (
              <p className="rfn">No apps to suggest on this statement.</p>
            )}
            <p className="rfn">Estimates are conservative and based on typical UK finance salaries. Nobody can pay to rank higher.</p>
          </aside>
        </div>
      </div>
      <AppPanelSlot org={org} appId={sp.app} closeHref={open ? `${here}?open=${encodeURIComponent(open)}${sp.pri ? `&pri=${sp.pri}` : ""}#line-${encodeURIComponent(open)}` : here} lineKey={open} />
    </div>
  );
}

function Empty({ head, tabs }: { head: React.ReactNode; tabs: React.ReactNode }) {
  return (
    <div className="w view">
      <div className="sheet">
        {head}
        {tabs}
        <p className="empty">No figures yet. Refresh from Xero on the Summary.</p>
      </div>
    </div>
  );
}

/** Value engine §4: the server sent counts only, so the blurred rows are placeholders, not the ledger. */
function Locked({ org, head, tabs, label, lines, netMoreYear }: { org: string; head: React.ReactNode; tabs: React.ReactNode; label: string; lines: number; netMoreYear: number | null }) {
  return (
    <div className="w view">
      <div className="sheet">
        {head}
        {tabs}
        <div className="lockw">
          <div className="lockrows" aria-hidden="true">
            {Array.from({ length: 9 }, (_, i) => (
              <div key={i} className="rg row">
                <span className="c fig">···</span>
                <span>━━━━━━━━━━━━</span>
                <span className="fig r">£ ━━━━</span>
                <span />
                <span>━━━━━━</span>
                <span />
                <span />
                <span />
              </div>
            ))}
          </div>
          <div className="lockc">
            <span className="lki">
              <LockIcon size={18} />
            </span>
            <h3>{label} is on the Business plan</h3>
            <p>
              <b>{lines}</b> line{lines === 1 ? "" : "s"} worth a look on your {label.toLowerCase()}
              {netMoreYear ? <>, worth about {gbpValue(netMoreYear)} a year after the apps&apos; costs</> : null}.
            </p>
            <p className="mut">Your free trial shows the KPIs. Upgrade to see every line, the apps that fit it and what each would save.</p>
            <Link className="btn k" href={`/app/${org}/billing`}>
              See plans
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
