import { HttpError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { auditView, type AuditFilters } from "@/lib/audit/view";
import { verifyAuditChain } from "@/lib/audit/verify";
import { SiteHeader } from "@/components/site-header";
import { DevMount } from "@/components/dev/dev-mount";
import { AdminSignIn } from "@/components/admin-sign-in";

export const dynamic = "force-dynamic";
export const metadata = { title: "Audit log · FlowStack" };

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 200) || undefined;
const when = (d: Date) => new Date(d).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "medium" });

/** SECURITY-BUILD §5.1: the audit log for admins, newest first, 100 a page. "Check the chain" runs audit:verify. */
export default async function AuditPage({ searchParams }: { searchParams: Search }) {
  try {
    await requireAdmin();
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return (
      <>
        <SiteHeader />
        <DevMount />
        <main className="wrap">
          <h1>Audit log</h1>
          <AdminSignIn next="/admin/audit" />
        </main>
      </>
    );
  }
  const q = await searchParams;
  const outcome = one(q.outcome);
  const before = Number(one(q.before));
  const f: AuditFilters = {
    action: one(q.action),
    actor: one(q.actor),
    org: one(q.org),
    outcome: outcome === "success" || outcome === "failure" ? outcome : undefined,
    from: one(q.from),
    to: one(q.to),
    before: Number.isInteger(before) && before > 0 ? before : undefined,
  };
  const [{ rows, next }, chain] = await Promise.all([auditView(f), one(q.verify) === "1" ? verifyAuditChain() : null]);
  const keep = new URLSearchParams(Object.entries({ ...f, before: undefined }).filter(([, v]) => v != null && v !== "") as [string, string][]);
  const nextHref = next ? `/admin/audit?${new URLSearchParams([...keep, ["before", String(next)]])}` : null;

  return (
    <>
      <SiteHeader />
      <DevMount />
      <main className="wrap">
        <h1>Audit log</h1>
        <p className="meta">
          Append-only and hash-chained. <a href={`/admin/audit?${new URLSearchParams([...keep, ["verify", "1"]])}`}>Check the chain</a>
          {chain ? (
            chain.ok ? (
              <> · <b>Chain OK</b> ({chain.rows} rows, anchor {chain.anchor === "genesis" ? "genesis" : <code>{chain.anchor?.slice(0, 12)}</code>})</>
            ) : (
              <> · <b>Chain broken</b>: {chain.breaks.length} problem(s), first at seq {chain.breaks[0]?.seq ?? "–"} ({chain.breaks[0]?.problem})</>
            )
          ) : null}
        </p>

        <form method="get" className="filters" action="/admin/audit">
          <label>
            Event starts with <input name="action" defaultValue={f.action} placeholder="auth." />
          </label>
          <label>
            Actor (id or email) <input name="actor" defaultValue={f.actor} />
          </label>
          <label>
            Business id <input name="org" defaultValue={f.org} />
          </label>
          <label>
            Outcome{" "}
            <select name="outcome" defaultValue={f.outcome ?? ""}>
              <option value="">Any</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
            </select>
          </label>
          <label>
            From <input type="date" name="from" defaultValue={f.from} />
          </label>
          <label>
            To <input type="date" name="to" defaultValue={f.to} />
          </label>
          <button type="submit">Filter</button> <a href="/admin/audit">Clear</a>
        </form>

        {rows.length === 0 ? (
          <p className="muted">No events match.</p>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>#</th>
                <th>When</th>
                <th>Actor</th>
                <th>Event</th>
                <th>Outcome</th>
                <th>Business</th>
                <th>Source</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.seq}>
                  <td className="code" title={r.hash}>{r.seq}</td>
                  <td>{when(r.at)}</td>
                  <td>{r.actorEmail ? (r.actor.startsWith("admin:") ? `${r.actorEmail} (admin)` : r.actorEmail) : <span className="code">{r.actor}</span>}</td>
                  <td className="code">{r.action}</td>
                  <td>
                    {r.outcome ?? "–"}
                    {r.reason ? <span className="muted"> · {r.reason}</span> : null}
                  </td>
                  <td>{r.orgId ? <a className="code" href={`/admin/audit?org=${r.orgId}`}>{r.orgId.slice(0, 8)}</a> : "–"}</td>
                  <td>{r.source ?? "–"}</td>
                  <td className="code small">{Object.keys(r.detail).length ? JSON.stringify(r.detail).slice(0, 160) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {nextHref ? (
          <p>
            <a href={nextHref}>Older events</a>
          </p>
        ) : null}
      </main>
    </>
  );
}
