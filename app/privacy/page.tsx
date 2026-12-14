import Link from "next/link";
import { DraftNotice, LegalLinks } from "@/components/legal";
import { PROCESSORS } from "@/lib/legal/processors";

export const metadata = { title: "Privacy notice · FlowStack" };

const WHEN: Record<string, string> = { always: "In use", optional: "Only if you turn it on", not_yet: "Not chosen yet" };

/**
 * Privacy notice (SECURITY-BUILD §6, UK GDPR arts 13–14). DRAFT until the lawyer's text arrives. The facts here
 * (what we hold, how long, where) come from docs/security/data-inventory.md and lib/legal/processors.ts: change them
 * there first.
 */
export default function PrivacyPage() {
  return (
    <main className="wrap prose">
      <h1>Privacy notice</h1>
      <DraftNotice />
      <p className="meta">Last updated: 14 December 2026</p>

      <h2>Who we are</h2>
      <p>
        FlowStack is run by [company name, registered in England and Wales, company number [number], registered office
        [address]]. For your account we are the controller. For the data we read from your business&apos;s Xero we act for
        your business (as its processor) and under its instructions; our <Link href="/terms">terms</Link> and data
        processing agreement cover that. Contact: [privacy contact email]. ICO registration number: [ICO number].
      </p>

      <h2>What we hold</h2>
      <ul>
        <li>
          <b>Your account:</b> your name, email and Xero user id, from &quot;Sign in with Xero&quot;. Your job title if you
          give it.
        </li>
        <li>
          <b>Your business, from Xero (read-only):</b> the organisation&apos;s name, currency and year end; report totals
          (profit and loss, balance sheet, trial balance); the chart of accounts; monthly totals per supplier. We
          don&apos;t store individual transactions, and we never write to your books.
        </li>
        <li>
          <b>What we work out from it:</b> the apps your bills show you use, the finance jobs that look manual (flags),
          and suggested apps.
        </li>
        <li>
          <b>What you tell us:</b> settings, answers about apps, feedback on flags, reviews and quote requests.
        </li>
        <li>
          <b>Billing:</b> your plan and Stripe&apos;s customer and subscription ids. Card details go straight to Stripe.
        </li>
        <li>
          <b>Security records:</b> sign-in sessions (browser family, times) and an audit log of security events. IP
          addresses are stored only as a keyed hash.
        </li>
      </ul>

      <h2>Why, and on what basis</h2>
      <ul>
        <li>To give you the service you signed up for: contract.</li>
        <li>To keep it secure, prevent abuse and fix faults: our legitimate interests.</li>
        <li>
          Ask&apos;s AI answers, sharing your prices in anonymous peer ranges, and the monthly digest: only with your
          consent, each off until your business turns it on in Settings, and you can turn it off at any time.
        </li>
        <li>Keeping billing records: legal obligation.</li>
      </ul>
      <p>
        We never sell your data, never use it for advertising, and never use Xero data to train AI models (Xero&apos;s
        developer terms forbid it, and so do we).
      </p>

      <h2>How long we keep it</h2>
      <ul>
        <li>After you disconnect Xero or delete your account: deleted within 24 hours.</li>
        <li>
          If Xero stops our access (you disconnected in Xero, or nobody used FlowStack for 60 days): deleted after 30
          days, so a fault on our side doesn&apos;t lose your answers. Reconnect within that time to keep them.
        </li>
        <li>Supplier totals: 24 months. Sign-in sessions: 90 days after they end.</li>
        <li>Security audit log: at least 13 months (it records an id, not your email).</li>
        <li>Database backups roll over within 6 hours, so deleted data leaves backups within 6 hours too.</li>
      </ul>

      <h2>Where it&apos;s held</h2>
      <p>
        Our database and app servers are in London. Some of the providers below are US companies; where your data
        reaches them, the transfer is covered by the UK International Data Transfer Addendum or the UK Extension to the
        EU-US Data Privacy Framework.
      </p>

      <h2 id="processors">Sub-processors</h2>
      <p>The companies that process data for us, what each one gets, and where.</p>
      <div className="table-wrap">
        <table className="tbl small">
          <thead>
            <tr>
              <th>Company</th>
              <th>Purpose</th>
              <th>Data</th>
              <th>Where</th>
              <th>Transfer safeguard</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {PROCESSORS.map((p) => (
              <tr key={p.name}>
                <td>{p.name}</td>
                <td>{p.purpose}</td>
                <td>{p.data}</td>
                <td>{p.region}</td>
                <td>{p.transfer}</td>
                <td>{WHEN[p.when]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>We&apos;ll update this list before adding a new sub-processor.</p>

      <h2>Cookies</h2>
      <p>
        One cookie to keep you signed in (and a short-lived one during the Xero sign-in). Your light or dark choice is
        kept in your browser. No advertising or tracking cookies.
      </p>

      <h2>Your rights</h2>
      <ul>
        <li>
          <b>Get a copy:</b> Settings → Your data → &quot;Download this business&apos;s data&quot;, or ask us for anything
          else we hold about you.
        </li>
        <li>
          <b>Delete:</b> Settings → &quot;Delete my account and data&quot;, or disconnect Xero in Settings.
        </li>
        <li>
          <b>Correct, restrict or object:</b> email [privacy contact email]. We answer within one month.
        </li>
        <li>
          <b>Complain:</b> to us first if you can, or to the Information Commissioner&apos;s Office at{" "}
          <a href="https://ico.org.uk/make-a-complaint/" rel="noopener noreferrer">ico.org.uk</a>.
        </li>
      </ul>

      <h2>Security</h2>
      <p>
        Read-only Xero access, tokens encrypted at rest, each business&apos;s data kept apart in the database, every
        connection encrypted, and a tamper-evident audit log. If something goes wrong that affects your data, we tell you
        and, where the law requires, the ICO within 72 hours.
      </p>

      <LegalLinks />
    </main>
  );
}
