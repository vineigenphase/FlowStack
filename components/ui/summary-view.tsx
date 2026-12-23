import Link from "next/link";
import { flaggedLines, kpiView, summaryView } from "@/lib/read/views";
import { RefreshButton } from "@/components/refresh-button";
import { AppQuestions } from "@/components/app-questions";
import { appQuestions } from "@/lib/detect/status";
import { apps as catalogApps } from "@/lib/catalog/load";
import { gbp, gbpValue, hoursMonth, lineHref, pct, when } from "@/lib/ui/format";
import { ParticleField } from "@/components/ui/particle-field";
import { AppLogo } from "@/components/ui/atoms";

/**
 * App UI (brief 23 Dec 2026): the Summary, as in the "FlowStack app (dev)" artifact. Hero over the particle field with a
 * live card of the top lines, the lines worth a look, what it's worth, the year to date, the apps found in your bills,
 * and the way into the statements. Every £ here is served by the value engine; no constants reach the page.
 *
 * `landing` renders the same screen on the public home page for the sample business (always labelled sample):
 * no refresh, no questions, and every way in goes to Xero sign-in (or the sample, when the demo is on).
 */
export type Landing = { signIn: string; signInLabel: string; demo: boolean };

export async function SummaryView({ org, landing }: { org: string; landing?: Landing }) {
  const s = await summaryView(org);
  if (!s) return null;
  const run = s.lastRun;
  const top = s.ready ? await flaggedLines(org) : [];
  const k = s.ready ? await kpiView(org) : null;
  const questions = s.ready ? await appQuestions(org) : [];
  const trial = s.plan === "trial";
  const t = trial ? s.totalsTrial : s.totals;
  const words = ["Your", "books,", "read", "line", "by", "line."];
  const statementsHref = landing ? (landing.demo ? "/demo" : landing.signIn) : `/app/${org}/statements/${trial ? "kpi" : "pl"}`;

  return (
    <>
      <ParticleField />
      <section className="hz" aria-label="Summary">
        <div className="w hero2">
          <div>
            <span className="eb">
              <i aria-hidden="true" />
              {landing ? (
                <>Sample business · {s.org.name}</>
              ) : (
                <>
                  {run?.finishedAt ? <>Read from Xero {when(run.finishedAt)}</> : <>Reading your Xero</>}
                  {s.sample ? " · sample data" : ""}
                </>
              )}
            </span>
            <h1 className="ht">
              {words.map((w, i) => (
                <span key={i} style={{ "--i": i } as React.CSSProperties}>
                  {w}&nbsp;
                </span>
              ))}
            </h1>
            <p className="hp">
              {landing ? (
                <>
                  FlowStack reads your profit and loss, balance sheet and cash flow from Xero and puts the app that clears each line in the margin.
                  {s.ready && s.lines ? <> In this sample business, {s.lines.flagged} of {s.lines.total} lines are worth a look{t && t.net > 0 ? <>, worth about {gbpValue(t.net)} a year after the apps&apos; costs</> : null}.</> : null}
                </>
              ) : s.ready ? (
                <>
                  {s.lines?.flagged ?? 0} of your {s.lines?.total ?? 0} lines are worth a look
                  {t && t.net > 0 ? <>, worth about {gbpValue(t.net)} a year after the apps&apos; costs</> : null}. {s.lines?.covered ?? 0} are covered by apps you already pay for.
                </>
              ) : (
                <>First refresh {run ? <>is {run.status}</> : "hasn't started"}. This page fills in as soon as it finishes.</>
              )}
            </p>
            <div className="ctas">
              {landing ? (
                <>
                  <a className="btn x" href={landing.signIn}>
                    {landing.signInLabel}
                  </a>
                  {landing.demo ? (
                    <a className="btn gh" href="/demo">
                      Open the sample
                    </a>
                  ) : (
                    <Link className="btn gh" href="/pricing">
                      See pricing
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <Link className="btn x" href={statementsHref}>
                    Open the statements
                  </Link>
                  <RefreshButton org={org} busy={run?.status === "running"} />
                </>
              )}
            </div>
            <div className="tr3">
              <span>Read-only Xero access</span>
              <span>Nobody pays to rank</span>
              <span>Ledger-verified reviews</span>
            </div>
          </div>
          {top.length ? (
            <div className="hcw" aria-hidden="true">
              <div className="hc">
                <div className="hc-h">
                  <span className="lv">
                    <i />
                    Live
                  </span>
                  <b>Lines worth a look</b>
                  <span className="mut">{s.sample ? "sample" : "from your Xero"}</span>
                </div>
                {top.slice(0, 4).map((l, i) => (
                  <div className="hr" key={l.key} style={{ "--i": i } as React.CSSProperties}>
                    <span className="hl1">
                      <span className="fig">{gbp(l.value)}</span>
                      <b>{l.name}</b>
                      <span className="hm">{pct(l.materiality)} of {l.statement === "bs" ? "assets" : "revenue"}</span>
                    </span>
                    <span className="cn">
                      <i />
                    </span>
                    <span className="hl2">
                      {l.topApp ? <AppLogo name={l.topApp.name} id={l.topApp.id} size="s" /> : null}
                      <span>
                        <b>{l.topApp?.name ?? "Being checked"}</b>
                        <small>{l.netValueYear ? <em>{gbpValue(l.netValueYear)}/yr</em> : l.topApp ? `${l.topApp.match}% match` : ""}</small>
                      </span>
                    </span>
                  </div>
                ))}
                {t && t.net > 0 ? (
                  <div className="hf">
                    <div>
                      <span className="mut">Worth a year, after the apps&apos; costs</span>
                      <span className="cnt">{gbpValue(t.net)}</span>
                      <small>{t.hours} h a month back</small>
                    </div>
                  </div>
                ) : null}
              </div>
              <span className="fb fb1">
                <i />
                {s.lines?.flagged ?? 0} lines to look at
              </span>
              {s.appsInUse?.length ? <span className="fb fb2">✓ {s.appsInUse.length} apps found in your bills</span> : null}
            </div>
          ) : null}
        </div>
        <span className="cue" aria-hidden="true">
          <span />
        </span>
      </section>

      {s.ready ? (
        <>
          <div className="w">
            <section className="glass ann" aria-labelledby="lwal">
              <div className="cap">
                <h2 id="lwal" className="kick">
                  Lines worth a look
                </h2>
                <span>Biggest first · open one to see why and the apps that fit</span>
              </div>
              {top.length === 0 ? (
                <p className="mut">Nothing stands out on your latest figures.</p>
              ) : (
                top.map((l, i) => (
                  <Row key={l.key} href={landing ? statementsHref : lineHref(org, l.key)} style={{ "--i": i } as React.CSSProperties}>
                    <span className="c fig">{{ pl: "P&L", bs: "BS", cf: "CF", trend: "KPI" }[l.statement]}</span>
                    <span className="nm">{l.name}</span>
                    <span className="fig r">{gbp(l.value)}</span>
                    <span className="ldr" aria-hidden="true" />
                    <span className="note">
                      {l.topApp ? (
                        <>
                          <AppLogo name={l.topApp.name} id={l.topApp.id} size="s" />
                          <b>{l.topApp.name}</b>
                          <span className="fig">
                            {l.savesMonth ? <>{hoursMonth(l.savesMonth)} · </> : null}
                            {l.netValueYear ? <b>{gbpValue(l.netValueYear)}/yr</b> : `${l.topApp.match}% match`}
                          </span>
                        </>
                      ) : (
                        <span className="mut">{l.cause ?? "Worth a look"}</span>
                      )}
                    </span>
                  </Row>
                ))
              )}
            </section>
          </div>

          {t && t.lines && t.net > 0 ? (
            <section className="worthb" aria-labelledby="worth">
              <div className="w">
                <h2 id="worth" className="kick">
                  What it&apos;s worth
                </h2>
                <p className="big">
                  The top app on each line could give back <b>{t.hours} hours a month</b> of work done by hand today.
                </p>
                <div className="worth">
                  <div>
                    <b className="fig">{gbpValue(t.net)}</b>
                    <span>a year, after the apps&apos; costs</span>
                  </div>
                  <div>
                    <b className="fig">{t.manual}h</b>
                    <span>a month done by hand today</span>
                  </div>
                  <div>
                    <b className="fig">{t.fte.toFixed(2)}</b>
                    <span>of a full-time finance role</span>
                  </div>
                </div>
                <p className="wfn">Estimates are conservative and based on typical UK finance salaries.</p>
                {!trial && s.avoidedHireValue ? (
                  <p className="wfn">You said you&apos;re planning to hire in finance: this could stand in for that hire, worth about {gbpValue(s.avoidedHireValue)} a year.</p>
                ) : null}
                {trial && s.netMoreYear ? (
                  <p className="wfn">
                    Your free trial shows the KPIs. The full statements show about {gbpValue(s.netMoreYear)} a year more.{" "}
                    <Link href={landing ? "/pricing" : `/app/${org}/billing`}>See plans</Link>
                  </p>
                ) : null}
              </div>
            </section>
          ) : null}

          {k ? (
            <section className="sx" aria-labelledby="ytd">
              <div className="w">
                <h2 id="ytd" className="kick">
                  Year to date
                </h2>
                <div className="nums">
                  <div>
                    <b className="fig">{gbpValue(k.revenue)}</b>
                    <span>Revenue</span>
                  </div>
                  <div>
                    <b className="fig">{k.grossMargin === null ? "n/a" : pct(k.grossMargin)}</b>
                    <span>Gross margin</span>
                  </div>
                  <div>
                    <b className="fig">{k.labourShare === null ? "n/a" : pct(k.labourShare)}</b>
                    <span>Staff costs, of revenue</span>
                  </div>
                  <div>
                    <b className="fig">{k.netShare === null ? "n/a" : pct(k.netShare)}</b>
                    <span>Net profit, of revenue</span>
                  </div>
                </div>
                <p className="note2">Staff costs are wages, employer&apos;s NI, pensions and other staff costs; contractors aren&apos;t included. &quot;n/a&quot; means those accounts aren&apos;t in your figures.</p>
              </div>
            </section>
          ) : null}

          <section className="sx" aria-labelledby="found">
            <div className="w">
              <h2 id="found" className="kick">
                Apps we found in your bills
              </h2>
              <div className="found">
                {(s.appsInUse ?? []).map((a) => (
                  <Link key={a.id} className="fnd" href={landing ? `/apps/${encodeURIComponent(a.id)}` : `/app/${org}/apps?app=${encodeURIComponent(a.id)}`}>
                    <AppLogo name={a.name} id={a.id} />
                    <span>
                      <b>{a.name}</b>
                      <small>
                        {gbp(a.spend12m)} in 12 months · seen in {a.monthsSeen} months
                      </small>
                    </span>
                  </Link>
                ))}
                {!s.appsInUse?.length ? <p className="fnd ghost">None detected from your supplier bills yet.</p> : null}
              </div>
              {landing ? null : <AppQuestions org={org} questions={questions} apps={catalogApps().map((a) => ({ id: a.id, name: a.name })).sort((x, y) => x.name.localeCompare(y.name))} />}
            </div>
          </section>

          <section className="endb" aria-label="Next step">
            <div className="w end2">
              <h2>{landing ? "Every line of your books, and what fits it." : "Every line, and what fits it."}</h2>
              {landing ? (
                <a className="btn x" href={landing.signIn}>
                  {landing.signInLabel} →
                </a>
              ) : (
                <Link className="btn x" href={statementsHref}>
                  Open the statements →
                </Link>
              )}
            </div>
          </section>
        </>
      ) : null}
    </>
  );
}

function Row({ href, style, children }: { href: string; style: React.CSSProperties; children: React.ReactNode }) {
  return (
    <Link className="ar" href={href} style={style}>
      {children}
    </Link>
  );
}
