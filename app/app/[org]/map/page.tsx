import Link from "next/link";
import { requireOrgReader } from "@/lib/auth/session";
import { stackMapView } from "@/lib/read/views";
import type { FunctionStatus, Link as XeroLink, MapFunction } from "@/lib/map/build";
import { gbp, lineHref } from "@/lib/ui/format";
import { AppLogo } from "@/components/ui/atoms";
import { AppPanelSlot } from "@/components/ui/app-panel";

import { redirectIfTrialEnded } from "@/lib/plan";
export const dynamic = "force-dynamic";

const STATUS: Record<FunctionStatus, string> = {
  gap: "Gap: no app",
  part_manual: "Part by hand",
  connected: "Connected",
  checking: "Being checked",
  quiet: "Nothing on your figures",
};
const LINK: Record<XeroLink, string> = {
  native: "Posts to Xero directly",
  via_app: "Reaches Xero through",
  csv: "Reaches Xero by CSV import (by hand)",
  unknown: "Link to Xero not in our catalogue yet",
};

const CLS: Record<FunctionStatus, string> = { gap: "gap", part_manual: "part", connected: "conn", checking: "", quiet: "" };

/** App UI (brief 23 Dec 2026): a finance job card wired to the Xero node (solid connected, dashed part by hand, thick amber gap). */
function JobCard({ org, f }: { org: string; f: MapFunction }) {
  const flagged = f.lines.filter((l) => l.state === "flagged");
  return (
    <section className={`job ${CLS[f.status]}`} aria-label={f.label}>
      <h3>
        {f.label}
        <span className={`gt ${CLS[f.status]}`}>{STATUS[f.status]}</span>
      </h3>
      {f.apps.length ? (
        f.apps.map((a) => (
          <p key={a.id}>
            <b>{a.name}</b> · {LINK[a.link]}
            {a.via ? ` ${a.via}` : ""}
          </p>
        ))
      ) : (
        <p>No app in use</p>
      )}
      {flagged.length ? (
        <p>
          {f.atStake ? <><span className="fig">{gbp(f.atStake)}</span> at stake · </> : null}
          {flagged.slice(0, 3).map((l, i) => (
            <span key={l.key}>
              {i ? ", " : ""}
              <Link href={lineHref(org, l.key)}>{l.code ? `${l.code} ${l.name}` : l.name}</Link>
            </span>
          ))}
          {flagged.length > 3 ? ` and ${flagged.length - 3} more` : ""}
        </p>
      ) : null}
      {f.status === "checking" ? <p className="mut">We&apos;re checking which accounts belong here.</p> : null}
      {f.suggestion && f.status === "gap" ? (
        <div className="bm">
          <AppLogo name={f.suggestion.name} id={f.suggestion.id} size="s" />
          <span>
            Best match <b>{f.suggestion.name}</b> <span className="fig mut">{f.suggestion.match}%</span>
          </span>
          <Link className="btn sm" href={`/app/${org}/map?app=${encodeURIComponent(f.suggestion.id)}`} scroll={false}>
            See more
          </Link>
        </div>
      ) : null}
    </section>
  );
}

export default async function MapPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ app?: string }> }) {
  const { org } = await params;
  const { app } = await searchParams;
  try {
    await requireOrgReader(org);
  } catch {
    return null;
  }
  await redirectIfTrialEnded(org);
  const m = await stackMapView(org);
  const head = (
    <div className="ph">
      <div>
        <h1>Stack map</h1>
        <p className="sub">Xero in the middle, each finance job around it, from your latest figures and the apps we found in your bills.</p>
      </div>
    </div>
  );
  if (!m) {
    return (
      <div className="w view">
        <div className="sheet">
          {head}
          <p className="empty">No figures yet. Refresh from Xero on the Summary.</p>
        </div>
      </div>
    );
  }
  const active = m.functions.filter((f) => f.status !== "quiet");
  const order: FunctionStatus[] = ["gap", "part_manual", "checking", "connected"];
  active.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.atStake - a.atStake);
  const quiet = m.functions.filter((f) => f.status === "quiet");
  const left = active.filter((_, i) => i % 2 === 0);
  const right = active.filter((_, i) => i % 2 === 1);

  return (
    <div className="w view">
      <div className="sheet">
        {head}
        <div className="legend" aria-label="Key">
          <span><i /> Connected</span>
          <span><i className="part" /> Part by hand</span>
          <span><i className="gap" /> Gap: worth a look</span>
          <span><i className="chk" /> Being checked</span>
        </div>
        <div className="smap">
          <div className="col l">{left.map((f) => <JobCard key={f.key} org={org} f={f} />)}</div>
          <div className="xnode">
            <b>Xero</b>
            <span>Your ledger</span>
            <em>Read-only: we never change it</em>
          </div>
          <div className="col rt">{right.map((f) => <JobCard key={f.key} org={org} f={f} />)}</div>
        </div>
        {quiet.length ? <p className="note2">Not showing up in your figures: {quiet.map((f) => f.label).join(", ")}.</p> : null}

        <h2 className="kick" style={{ marginTop: 48 }}>Fixes, in order</h2>
        {m.fixes.length ? (
          <div>
            {m.fixes.map((x) => (
              <div className="fxr" key={x.fn}>
                <span className="no">{x.n}</span>
                <div>
                  <b>{x.title}</b>
                  <small>{x.why}</small>
                  {x.lineKeys.length ? (
                    <small>
                      Evidence:{" "}
                      {x.lineKeys.slice(0, 4).map((k, i) => (
                        <span key={k}>
                          {i ? ", " : ""}
                          <Link href={lineHref(org, k)}>{m.functions.find((f) => f.key === x.fn)?.lines.find((l) => l.key === k)?.name ?? k}</Link>
                        </span>
                      ))}
                    </small>
                  ) : null}
                </div>
                <div className="v">{x.atStake ? <b>{gbp(x.atStake)}</b> : null}</div>
              </div>
            ))}
          </div>
        ) : (
          <p className="mut">Nothing to add or change on your latest figures.</p>
        )}
        <p className="note2">
          Apps you already pay for come first: getting them working properly usually beats adding another. Links to Xero come from our catalogue,
          which a person hasn&apos;t checked yet.
        </p>
      </div>
      <AppPanelSlot org={org} appId={app} closeHref={`/app/${org}/map`} />
    </div>
  );
}
