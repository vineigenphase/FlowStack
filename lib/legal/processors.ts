/**
 * Sub-processors (SECURITY-BUILD §6, Xero S4): the one list both /privacy#processors and
 * docs/security/sub-processors.md show (tests/legal.test.ts keeps them in step). Regions checked 14 Dec 2026:
 * Neon project round-mouse-47017658 is aws-eu-west-2 (London), vercel.json pins functions to lhr1 (London).
 * Everything marked "check" is an owner action in docs/security/owner-actions.md.
 */
export type Processor = {
  name: string;
  purpose: string;
  data: string;
  region: string;
  /** How a transfer outside the UK is covered, when there is one. */
  transfer: string;
  /** Live now, only when a setting is on, or not chosen yet. */
  when: "always" | "optional" | "not_yet";
};

export const PROCESSORS: Processor[] = [
  {
    name: "Vercel",
    purpose: "Hosting: runs the website and the app",
    data: "Everything the app handles passes through it in memory; request logs (IP address, browser) kept by Vercel for a short time",
    region: "London (lhr1) for the app; static files from Vercel's worldwide network",
    transfer: "Vercel Inc. is in the US: UK International Data Transfer Addendum to the EU SCCs in Vercel's DPA",
    when: "always",
  },
  {
    name: "Neon",
    purpose: "Database",
    data: "Everything we hold: your account, your businesses' settings and the figures we derive from Xero, with Xero tokens encrypted",
    region: "London (AWS eu-west-2)",
    transfer: "Stored in the UK. Neon Inc. is in the US (support access): UK Addendum in Neon's DPA",
    when: "always",
  },
  {
    name: "Stripe",
    purpose: "Billing",
    data: "Name, email, the business name and plan; card details go straight to Stripe and never reach us",
    region: "Stripe's UK and EU entities, with processing in the US",
    transfer: "UK Addendum in Stripe's DPA; Stripe Inc. is certified under the UK Extension to the EU-US Data Privacy Framework",
    when: "always",
  },
  {
    name: "Sentry",
    purpose: "Error reports, so we can fix faults",
    data: "Technical error details, scrubbed before sending: no emails, tokens, cookies or ledger figures",
    region: "Check: US unless the project is on Sentry's EU (Frankfurt) region",
    transfer: "If US: UK Addendum in Sentry's DPA",
    when: "always",
  },
  {
    name: "Anthropic",
    purpose: "Answers in Ask",
    data: "Only when your business turns Ask's AI on: your question and a summary (industry, size band, app names, which finance jobs need a look); never amounts or transactions. Not used to train models.",
    region: "US",
    transfer: "UK Addendum in Anthropic's commercial terms and DPA",
    when: "optional",
  },
  {
    name: "Email provider",
    purpose: "Sending emails (not chosen yet; no emails are sent today)",
    data: "Your email address and the message",
    region: "To be decided",
    transfer: "To be decided before any email is sent",
    when: "not_yet",
  },
  {
    name: "Tavily",
    purpose: "Reading app vendors' public websites for our app catalogue",
    data: "None of yours: only public vendor web addresses",
    region: "US",
    transfer: "No personal data is sent",
    when: "always",
  },
];
