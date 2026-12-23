import Link from "next/link";
import { appCategories } from "@/lib/catalog/load";
import { listApps } from "@/lib/catalog/directory";
import { SiteHeader } from "@/components/site-header";
import { factText } from "@/lib/ui/facts";
import { getSession, requireOrgReader } from "@/lib/auth/session";
import { appValuesView } from "@/lib/read/views";
import { gbpValue } from "@/lib/ui/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Apps · FlowStack" };

const MARKETS = ["UK", "US", "CA", "AU"] as const;

/** Public directory. Alphabetical inside each finance job: nothing here is ranked, and no app pays to appear. */
/** The signed-in business's £ a year per app (value engine §5), or null for visitors. */
async function valuesFor(): Promise<Map<string, number> | null> {
  try {
    const s = await getSession();
    if (!s.activeOrgId) return null;
    await requireOrgReader(s.activeOrgId);
    return await appValuesView(s.activeOrgId);
  } catch {
    return null;
  }
}

export default async function AppsPage({ searchParams }: { searchParams: Promise<{ market?: string; sort?: string }> }) {
  const { market: m, sort } = await searchParams;
  const market = MARKETS.find((x) => x === m) ?? undefined;
  const values = await valuesFor();
  const bySaved = sort === "saved" && values !== null;
  const worth = (id: string) => values?.get(id) ?? -Infinity;
  const apps = (await listApps({ market })).sort((a, b) => (bySaved ? worth(b.id) - worth(a.id) : 0) || a.name.localeCompare(b.name));
  const q = (x: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries(x).filter((e): e is [string, string] => !!e[1]));
    return p.size ? `/apps?${p}` : "/apps";
  };
  const groups = appCategories()
    .map((c) => ({ ...c, apps: apps.filter((a) => a.categories.some((x) => x.key === c.key)) }))
    .filter((g) => g.apps.length);

  return (
    <>
      <SiteHeader />
      <main className="wrap">
        <h1>Apps that work with Xero</h1>
        <p className="meta">
          {apps.length} apps across {groups.length} finance jobs. Alphabetical, never ranked: rankings only appear against your own figures,
          and no app pays to appear.
        </p>
        <nav className="chips" aria-label="Market">
          <Link href={q({ sort })} aria-current={!market ? "page" : undefined}>All markets</Link>
          {MARKETS.map((x) => (
            <Link key={x} href={q({ market: x, sort })} aria-current={market === x ? "page" : undefined}>{x}</Link>
          ))}
        </nav>
        {values ? (
          <nav className="chips" aria-label="Sort">
            <Link href={q({ market })} aria-current={!bySaved ? "page" : undefined}>A to Z</Link>
            <Link href={q({ market, sort: "saved" })} aria-current={bySaved ? "page" : undefined}>Money saved</Link>
          </nav>
        ) : null}
        <p className="note small">
          Draft catalogue: every entry is unchecked by a person yet. Facts and prices come only from each vendor&apos;s own site, with the
          exact words and page they came from. Anything we couldn&apos;t find says so.
        </p>

        {groups.length === 0 ? <p className="muted">No apps found for this filter.</p> : null}
        {groups.map((g) => (
          <section key={g.key}>
            <h2>{g.label} <span className="muted small">{g.apps.length}</span></h2>
            <ul className="dir">
              {g.apps.map((a) => (
                <li key={a.id}>
                  <Link href={`/apps/${a.id}`} className="dir-link">
                    <b>{a.name}</b>
                    <span className="small">
                      {a.priceFrom.state === "found" || a.priceFrom.state === "verified" ? factText("price_from_gbp", a.priceFrom.value) : <span className="muted">Price not published</span>}
                    </span>
                    <span className="muted small">{a.markets.join(" · ")} · {a.factsKnown}/{a.factsTotal} facts</span>
                    {values?.has(a.id) ? <span className="small">£ / year for you: <b>{gbpValue(values.get(a.id)!)}</b></span> : null}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
    </>
  );
}
