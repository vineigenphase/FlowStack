import type { ReactNode } from "react";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { HttpError } from "@/lib/api";
import { requireOrgReader } from "@/lib/auth/session";
import { withOrg } from "@/lib/db/client";
import { orgs } from "@/db/schema";
import { signInHref } from "@/lib/ui/signin";
import { ReportProblem } from "@/components/report-problem";
import { myOrgs } from "@/lib/me";
import { DevMount } from "@/components/dev/dev-mount";
import { LegalLinks } from "@/components/legal";
import { XeroBanner } from "@/components/xero-connection";
import { XeroButton } from "@/components/xero-button";
import { AppTopBar } from "@/components/ui/app-top-bar";
import { planOf } from "@/lib/plan";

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
  const plan = await planOf(org);
  // App UI (brief 23 Dec 2026): the frosted top bar, content on frosted sheets, the Summary over the particle field.
  return (
    <div className="ui">
      <AppTopBar org={org} name={o?.name ?? "Organisation"} plan={plan} sample={Boolean(o?.sample)} orgs={mine} guest={guest} />
      {o?.sample ? (
        <div className="banner2" role="note">
          <div className="w">
            <strong>Sample data:</strong> not a real business.
            {guest ? " You're in the demo: your answers and shortlist are kept for 24 hours and nobody else sees them." : null}
          </div>
        </div>
      ) : null}
      <XeroBanner org={org} guest={guest} />
      <main className="m">{children}</main>
      <footer className="ft">
        <div className="w">
          <span>FlowStack · Xero access is read-only{o?.sample ? ` · ${o.name} is sample data` : ""}</span>
          <span>
            <ReportProblem /> <LegalLinks />
          </span>
        </div>
      </footer>
      {guest ? null : <DevMount org={org} />}
    </div>
  );
}
