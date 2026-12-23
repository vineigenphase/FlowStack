import { requireOrgReader } from "@/lib/auth/session";
import { redirectIfTrialEnded } from "@/lib/plan";
import { SummaryView } from "@/components/ui/summary-view";

export const dynamic = "force-dynamic";

/** App UI (brief 23 Dec 2026): the Summary (components/ui/summary-view.tsx, shared with the public home page). */
export default async function OrgPage({ params }: { params: Promise<{ org: string }> }) {
  const { org } = await params;
  try {
    await requireOrgReader(org);
  } catch {
    return null; // the layout shows sign-in / not found
  }
  await redirectIfTrialEnded(org);
  return <SummaryView org={org} />;
}
