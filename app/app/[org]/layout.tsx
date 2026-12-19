import type { ReactNode } from "react";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { HttpError } from "@/lib/api";
import { requireOrgReader } from "@/lib/auth/session";
import { withOrg } from "@/lib/db/client";
import { orgs } from "@/db/schema";
import { OrgNav } from "@/components/org-nav";
import { SignOut } from "@/components/sign-out";
import { signInHref } from "@/lib/ui/signin";
import { OrgSwitcher } from "@/components/org-switcher";
import { ReportProblem } from "@/components/report-problem";
import { myOrgs } from "@/lib/me";
import { DevMount } from "@/components/dev/dev-mount";
import { LegalLinks } from "@/components/legal";
import { XeroBanner } from "@/components/xero-connection";
import { XeroButton } from "@/components/xero-button";

export const dynamic = "force-dynamic";

/** Header, sign-in gate and tabs for every org page. Each page still checks membership itself. */
export default async function OrgLayout({ children, params }: { children: ReactNode; params: Promise<{ org: string }> }) {
  const { org } = await params;
  let userId: string | null;
  let guest = false;
  try {
    const r = await requireOrgReader(org);
    userId = r.userId;
    guest = r.guest;
  } catch (e) {
    if (e instanceof HttpError && e.status === 401) {
      const si = signInHref(`/app/${org}`);
      return (
        <main className="wrap">
          <h1>Sign in</h1>
          <p>Sign in to see this organisation.</p>
          <p><XeroButton kind="signin" href={si.href} dev={si.dev} /></p>
        </main>
      );
    }
    return (
      <main className="wrap">
        <h1>Not found</h1>
        <p>This organisation doesn&apos;t exist or you&apos;re not a member. <Link href="/">Home</Link></p>
      </main>
    );
  }
  const mine = userId && !guest ? (await myOrgs(userId)).map((x) => ({ id: x.id, name: x.name, sample: x.sample })) : [];
  const [o] = await withOrg(org, (tx) => tx.select({ name: orgs.name, sample: orgs.sample }).from(orgs).where(eq(orgs.id, org)));
  return (
    <>
      <header className="top">
        <div className="wrap top-inner">
          <Link href="/" className="brand">FlowStack</Link>
          <span className="org-name">
            {mine.length > 1 && mine.some((x) => x.id === org) ? (
              <OrgSwitcher current={org} orgs={mine} />
            ) : (
              <>
                {o?.name ?? "Organisation"}
              </>
            )}
            {o?.sample ? <span className="tag">sample data</span> : null}
          </span>
          <Link href="/apps" className="top-link">Apps</Link>
          {guest ? <a className="top-link" href="/connect">Connect your Xero</a> : <SignOut />}
        </div>
        <div className="wrap"><OrgNav org={org} /></div>
      </header>
      {o?.sample ? (
        <div className="banner" role="note">
          <div className="wrap">
            <strong>Sample data:</strong> not a real business.
            {guest ? " You're in the demo: your answers and shortlist are kept for 24 hours and nobody else sees them." : null}
          </div>
        </div>
      ) : null}
      <XeroBanner org={org} guest={guest} />
      <main className="wrap">{children}</main>
      <footer className="wrap foot">
        <ReportProblem />
        <LegalLinks />
      </footer>
      {guest ? null : <DevMount org={org} />}
    </>
  );
}
