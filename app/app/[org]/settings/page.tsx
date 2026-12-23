import { peerPricesEnabled } from "@/lib/prices";
import { guestOn, requireOrgMember } from "@/lib/auth/session";
import { getSettings, INDUSTRIES } from "@/lib/orgs/settings";
import { SettingsForm } from "@/components/settings-form";
import { ActiveSessions } from "@/components/active-sessions";
import { ThemeToggle } from "@/components/theme-toggle";
import Link from "next/link";
import { subscriptionOf } from "@/lib/api/contract";
import { YourData } from "@/components/your-data";
import { XeroConnection } from "@/components/xero-connection";
import { orgs } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { eq } from "drizzle-orm";

import { PageSheet } from "@/components/ui/page-sheet";

export const dynamic = "force-dynamic";

export default async function SettingsPage({ params, searchParams }: { params: Promise<{ org: string }>; searchParams: Promise<{ delete?: string }> }) {
  const { org } = await params;
  const mismatch = (await searchParams).delete === "confirm";
  if (await guestOn(org)) {
    return (
      <section className="panel">
        <h2>Settings isn&apos;t part of the demo</h2>
        <p>This is a sample business. Connect your own Xero to use settings.</p>
      </section>
    );
  }
  let via: string;
  let canDisconnect: boolean;
  try {
    const m = await requireOrgMember(org);
    via = m.via;
    canDisconnect = (m.via === "org" && m.role === "owner") || m.isAdmin;
  } catch {
    return null;
  }
  const s = await getSettings(org);
  if (!s) return null;
  const [o] = await (await adminDb()).select({ name: orgs.name }).from(orgs).where(eq(orgs.id, org));
  const orgName = o?.name ?? "this business";
  const tester = (await subscriptionOf(org)).status === "design_partner";
  return (
    <PageSheet title="Settings">
      <p className="meta">Your industry and markets decide which apps we suggest.</p>
      <div className="sets">
        <section>
          <h2>Your business</h2>
          <SettingsForm org={org} industries={[...INDUSTRIES]} initial={s} peerPrices={peerPricesEnabled()} />
        </section>
        <section>
          <h2>Appearance</h2>
          <ThemeToggle />
        </section>
        <section>
          <ActiveSessions />
        </section>
        <section>
          <h2>Plan and billing</h2>
          {tester ? <p>You&apos;re a design partner: free, with full access, until launch. Thank you.</p> : null}
          <p>
            <Link className="btn" href={`/app/${org}/billing`}>Plans and billing</Link>
          </p>
        </section>
        <section>
          <XeroConnection org={org} orgName={orgName} canDisconnect={canDisconnect} />
        </section>
        <section>
          <YourData org={org} canExport={via === "org"} mismatch={mismatch} />
        </section>
      </div>
    </PageSheet>
  );
}
