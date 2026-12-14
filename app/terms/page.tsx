import Link from "next/link";
import { DraftNotice, LegalLinks } from "@/components/legal";

export const metadata = { title: "Terms · FlowStack" };

/** Terms of service (SECURITY-BUILD §6). DRAFT until the lawyer's text arrives: placeholders only, in plain words. */
export default function TermsPage() {
  return (
    <main className="wrap prose">
      <h1>Terms of service</h1>
      <DraftNotice />
      <p className="meta">Last updated: 14 December 2026</p>

      <h2>1. Who these terms are with</h2>
      <p>[Company name, number and address]. By connecting Xero or subscribing, your business agrees to these terms.</p>

      <h2>2. What FlowStack does</h2>
      <p>
        FlowStack reads your business&apos;s Xero data (read-only), shows which finance jobs look manual, and suggests
        apps. Suggestions are information, not financial, tax or legal advice: you decide what to buy. No app pays to
        appear or to rank higher.
      </p>

      <h2>3. Your Xero connection</h2>
      <p>
        You must be allowed to connect the Xero organisation you connect. You can disconnect at any time in Settings or
        in Xero; we then delete your data as the <Link href="/privacy">privacy notice</Link> says.
      </p>

      <h2>4. Your data</h2>
      <p>
        Your business&apos;s data stays yours. We process it only to provide FlowStack, under our data processing
        agreement ([link to DPA]), and never sell it or use it to train AI models.
      </p>

      <h2>5. Plans and payment</h2>
      <p>[Plans, prices, billing period, renewal, cancellation and refunds: to be supplied.]</p>

      <h2>6. Reviews</h2>
      <p>
        You may review only apps your own ledger shows you pay for. Reviews must be honest and your own. Incentivised
        reviews are labelled. We may remove reviews that break these rules.
      </p>

      <h2>7. Acceptable use</h2>
      <p>[No misuse, reverse engineering, scraping or attempts to reach other customers&apos; data: to be supplied.]</p>

      <h2>8. Liability</h2>
      <p>[Limits of liability: to be supplied.]</p>

      <h2>9. Ending</h2>
      <p>
        You can stop at any time: Settings → &quot;Delete my account and data&quot;. [Our right to end or suspend: to be
        supplied.]
      </p>

      <h2>10. Law</h2>
      <p>[Governing law and courts: to be supplied, expected England and Wales.]</p>

      <LegalLinks />
    </main>
  );
}
