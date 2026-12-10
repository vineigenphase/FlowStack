import { HttpError } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { SiteHeader } from "@/components/site-header";
import { DevMount } from "@/components/dev/dev-mount";
import { AdminSignIn } from "@/components/admin-sign-in";
import { allBusinesses } from "@/lib/dev/links";
import { scenarioIds } from "@/lib/scenarios/check";
import { SCENARIO_ROOT } from "@/lib/scenarios/run";
import { liveCheck } from "@/lib/scenarios/live";

export const dynamic = "force-dynamic";
export const metadata = { title: "Scenario checks · FlowStack" };

/**
 * ENGINE-V2 §4.3 "Scenario checks": choose a scenario and a connected business → its latest refresh compared with
 * scenarios/<id>/expected.yaml. Each failing line links to the line page, where the Engine panel opens on it.
 */
export default async function ScenariosPage({ searchParams }: { searchParams: Promise<{ scenario?: string; org?: string }> }) {
  const { scenario, org } = await searchParams;
  try {
    await requireAdmin();
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
    return (
      <>
        <SiteHeader />
        <main className="wrap">
          <h1>Scenario checks</h1>
          <AdminSignIn next="/admin/scenarios" />
        </main>
      </>
    );
  }
  const ids = scenarioIds(SCENARIO_ROOT);
  const businesses = await allBusinesses();
  const validOrg = org && /^[0-9a-f-]{36}$/.test(org) ? org : null;
  const res = scenario && ids.includes(scenario) && validOrg ? await liveCheck(scenario, validOrg) : null;
  const passed = res ? res.rows.filter((r) => r.pass).length : 0;
  return (
    <>
      <SiteHeader />
      {validOrg ? <DevMount org={validOrg} /> : null}
      <main className="wrap">
        <h1>Scenario checks</h1>
        <p className="meta">
          Compares a connected test business&apos;s latest refresh with the scenario&apos;s golden answers. Offline: <code>pnpm scenario:offline all</code>. Runbook:{" "}
          <code>docs/LIVE-TEST.md</code>.
        </p>
        <form className="card" method="get">
          <label>
            Scenario{" "}
            <select name="scenario" defaultValue={scenario ?? ""} required>
              <option value="" disabled>
                Choose…
              </option>
              {ids.map((i) => (
                <option key={i} value={i}>
                  {i}
                </option>
              ))}
            </select>
          </label>{" "}
          <label>
            Business{" "}
            <select name="org" defaultValue={validOrg ?? ""} required>
              <option value="" disabled>
                Choose…
              </option>
              {businesses.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                  {b.sample ? " (sample)" : ""}
                </option>
              ))}
            </select>
          </label>{" "}
          <button className="btn" type="submit">
            Check
          </button>
        </form>
        {scenario && validOrg && !res ? <p className="muted">This business has no successful refresh yet.</p> : null}
        {res ? (
          <section className="card">
            <span className="card-head">
              <b>
                {passed === res.rows.length ? "Pass" : "Fail"} · {passed} of {res.rows.length} checks
              </b>
              <span className="muted small">Run {res.runId}</span>
            </span>
            <div className="table-scroll">
              <table className="tbl small">
                <thead>
                  <tr>
                    <th>Result</th>
                    <th>Check</th>
                    <th>What we saw</th>
                    <th>Engine panel</th>
                  </tr>
                </thead>
                <tbody>
                  {res.rows.map((r, k) => (
                    <tr key={k}>
                      <td>{r.pass ? "Pass" : <b>Fail</b>}</td>
                      <td>{r.check}</td>
                      <td>{r.detail}</td>
                      <td>{r.line ? <a href={`/app/${validOrg}/lines/${encodeURIComponent(r.line)}`}>Open line</a> : ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </main>
    </>
  );
}
