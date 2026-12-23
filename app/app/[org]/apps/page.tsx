import Link from "next/link";
import { requireOrgReader } from "@/lib/auth/session";
import { appCategories } from "@/lib/catalog/load";
import { listApps } from "@/lib/catalog/directory";
import { appValuesView } from "@/lib/read/views";
import { factText } from "@/lib/ui/facts";
import { gbpValue } from "@/lib/ui/format";
import { AppLogo } from "@/components/ui/atoms";
import { AppPanelSlot } from "@/components/ui/app-panel";
import { PageSheet } from "@/components/ui/page-sheet";

import { redirectIfTrialEnded } from "@/lib/plan";
export const dynamic = "force-dynamic";

const MARKETS = ["UK", "US", "CA", "AU"] as const;
type SP = { q?: string; job?: string; market?: string; sort?: string; app?: string };

/**
 * App UI (brief 23 Dec 2026): the App directory inside the app. Search, sentence filters and the £ a year for this
 * business (value engine §5); a row opens the app panel (?app=), the full dossier stays at /apps/[id]. Never ranked
 * by payment: A to Z unless you sort by money saved.
 */
export default async function OrgAppsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<SP> }) {
  const { org } = await params;
  const sp = await searchParams;
  try {
    await requireOrgReader(org);
  } catch {
    return null;
  }
  await redirectIfTrialEnded(org);
  const cats = appCategories();
  const job = cats.find((c) => c.key === sp.job)?.key;
  const market = MARKETS.find((m) => m === sp.market);
  const q = (sp.q ?? "").trim().slice(0, 80).toLowerCase();
  const values = await appValuesView(org);
  const bySaved = sp.sort === "saved";
  const worth = (id: string) => values.get(id) ?? -Infinity;
  const apps = (await listApps({ category: job, market }))
    .filter((a) => !q || a.name.toLowerCase().includes(q) || a.categories.some((c) => c.label.toLowerCase().includes(q)))
    .sort((a, b) => (bySaved ? worth(b.id) - worth(a.id) : 0) || a.name.localeCompare(b.name));
  const here = (x: Partial<SP>) => {
    const u = new URLSearchParams(Object.entries({ q: sp.q, job, market, sort: bySaved ? "saved" : undefined, ...x }).filter((e): e is [string, string] => Boolean(e[1])));
    return u.size ? `/app/${org}/apps?${u}` : `/app/${org}/apps`;
  };

  return (
    <PageSheet title="App directory" overlay={<AppPanelSlot org={org} appId={sp.app} closeHref={here({ app: undefined })} />}>
      <form className="q" method="get" action={`/app/${org}/apps`} role="search">
        <label htmlFor="dq" className="sr-only">
          Search apps
        </label>
        <input id="dq" name="q" defaultValue={sp.q ?? ""} placeholder="Search apps or finance jobs" autoComplete="off" />
        {job ? <input type="hidden" name="job" value={job} /> : null}
        {market ? <input type="hidden" name="market" value={market} /> : null}
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
      </form>
      <form className="fs" method="get" action={`/app/${org}/apps`}>
        {sp.q ? <input type="hidden" name="q" value={sp.q} /> : null}
        Show apps for{" "}
        <label className="sr-only" htmlFor="djob">
          Finance job
        </label>
        <select id="djob" name="job" className="ddb" defaultValue={job ?? ""}>
          <option value="">every finance job</option>
          {cats.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>{" "}
        in{" "}
        <label className="sr-only" htmlFor="dmk">
          Market
        </label>
        <select id="dmk" name="market" className="ddb" defaultValue={market ?? ""}>
          <option value="">every market</option>
          {MARKETS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        , sorted{" "}
        <label className="sr-only" htmlFor="dsort">
          Sort
        </label>
        <select id="dsort" name="sort" className="ddb" defaultValue={bySaved ? "saved" : ""}>
          <option value="">A to Z</option>
          <option value="saved">by money saved for you</option>
        </select>{" "}
        <button type="submit" className="btn sm">
          Show
        </button>
      </form>
      <p className="note2">
        {apps.length} app{apps.length === 1 ? "" : "s"}. Draft catalogue: facts and prices come only from each vendor&apos;s own site, with the page they came from. No app pays to appear.
      </p>

      <div className="ldg" role="region" aria-label="Apps" tabIndex={0}>
        <div>
          <div className="dg h" aria-hidden="true">
            <span>App</span>
            <span className="r">£ / year for you</span>
            <span>Markets</span>
            <span>Facts</span>
            <span>Price from</span>
            <span>Job</span>
            <span />
          </div>
          {apps.length === 0 ? <p className="empty">No apps match. <Link href={`/app/${org}/apps`}>Clear the filters</Link></p> : null}
          {apps.map((a) => (
            <Link key={a.id} className={`dg dr${sp.app === a.id ? " sel" : ""}`} href={here({ app: a.id })} scroll={false}>
              <span className="an">
                <AppLogo name={a.name} id={a.id} />
                <span>
                  <span className="t">
                    <b>{a.name}</b>
                    {a.sample ? <span className="stt smp">draft entry</span> : null}
                  </span>
                  <small>{a.categories.map((c) => c.label).join(" · ")}</small>
                </span>
              </span>
              <span className="fig r sv">{values.has(a.id) ? gbpValue(values.get(a.id)!) : ""}</span>
              <span className="cell">{a.markets.join(" · ")}</span>
              <span className="cell fig">
                {a.factsKnown}/{a.factsTotal}
              </span>
              <span className="cell">{a.priceFrom.state === "found" || a.priceFrom.state === "verified" ? factText("price_from_gbp", a.priceFrom.value) : <span className="cv">Not published</span>}</span>
              <span className="cell">{a.categories[0]?.label ?? ""}</span>
              <span aria-hidden="true">›</span>
            </Link>
          ))}
        </div>
      </div>
    </PageSheet>
  );
}
