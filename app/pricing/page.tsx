import Link from "next/link";
import { plansView } from "@/lib/api/contract";
import { TRIAL_DAYS } from "@/lib/plan";
import { PageSheet } from "@/components/ui/page-sheet";

export const dynamic = "force-dynamic";
export const metadata = { title: "Pricing · FlowStack" };

/**
 * App UI (brief 23 Dec 2026): plans side by side. Prices live in catalog/plans.yaml and are OPEN (CHANGES-v1.1 §4
 * item 1), so each shows "Price to be confirmed" until the owner sets one; nothing here is a placeholder figure.
 */
const ROWS: [string, boolean, boolean][] = [
  ["KPI trends over 12 months, and the apps that fit them", true, true],
  ["Profit and loss, balance sheet and cash flow, line by line", false, true],
  ["The apps that fit every line, with time and £ saved", false, true],
  ["Quotes from up to 3 vendors, without sharing your ledger", false, true],
  ["After-install checks at day 7, 30 and 90", false, true],
  ["Read-only Xero access", true, true],
];

export default function PricingPage() {
  const plans = plansView().filter((p) => p.available && p.interval !== "one_off");
  const price = (n: number | null, per: string) => (n === null ? "Price to be confirmed" : `£${n.toLocaleString("en-GB")} ${per}`);
  return (
    <div className="ui">
      <header className="top">
        <div className="in">
          <Link className="brand" href="/">
            FlowStack
          </Link>
          <nav className="nav" aria-label="Main">
            <Link href="/apps">Apps</Link>
            <Link href="/pricing" aria-current="page">
              Pricing
            </Link>
          </nav>
          <span className="sp" />
          <div className="org">
            <Link className="orgb" href="/connect">
              Connect Xero
            </Link>
          </div>
        </div>
      </header>
      <main className="m">
        <PageSheet title="Pricing">
          <p className="meta">Start with a {TRIAL_DAYS}-day free trial on the KPIs. Nobody can pay to rank higher, on any plan.</p>
          <div className="ldg" role="region" aria-label="Plans" tabIndex={0}>
            <table className="pt">
              <thead>
                <tr>
                  <th scope="col">What you get</th>
                  <th scope="col">
                    Free trial<b>£0</b>
                    {TRIAL_DAYS} days
                  </th>
                  {plans.map((p) => (
                    <th key={p.id} scope="col">
                      {p.label}
                      <b>{price(p.priceGbp, p.interval === "year" ? "a year" : "a month")}</b>
                      {p.auditIncluded ? "Stack audit included" : p.auditPriceGbp !== null ? `Plus a one-off audit, £${p.auditPriceGbp}` : "Plus a one-off stack audit"}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map(([label, trial, paid]) => (
                  <tr key={label}>
                    <td>{label}</td>
                    <td className={trial ? "y" : "n"}>{trial ? "Yes" : "No"}</td>
                    {plans.map((p) => (
                      <td key={p.id} className={paid ? "y" : "n"}>
                        {paid ? "Yes" : "No"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            <Link className="btn k" href="/connect">
              Start the free trial
            </Link>
          </p>
          <section className="faq" aria-label="Questions">
            <h2>Questions</h2>
            <details>
              <summary>Do you change anything in Xero?</summary>
              <p>No. We ask Xero for read-only access and never write to your ledger.</p>
            </details>
            <details>
              <summary>Do vendors pay to be recommended?</summary>
              <p>No. Apps are ranked on your own figures. Vendors can correct their listing for free, and that never changes ranking.</p>
            </details>
            <details>
              <summary>Is my data used to train AI?</summary>
              <p>No. Nothing from your Xero is used to train any model.</p>
            </details>
          </section>
        </PageSheet>
      </main>
    </div>
  );
}
