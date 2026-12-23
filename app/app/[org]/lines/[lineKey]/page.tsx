import { redirect } from "next/navigation";
import { requireOrgReader } from "@/lib/auth/session";
import { lineView } from "@/lib/read/views";
import { isPriority } from "@/lib/rank/priority";

import { redirectIfTrialEnded } from "@/lib/plan";
export const dynamic = "force-dynamic";

/**
 * App UI (brief 23 Dec 2026): a line deep link opens its statement with that row expanded. Lines a trial can't see
 * (lineView returns null) land on the locked P&L, which shows counts only.
 */
export default async function LinePage({ params, searchParams }: { params: Promise<{ org: string; lineKey: string }>; searchParams: Promise<{ priority?: string; pri?: string }> }) {
  const { org, lineKey } = await params;
  const sp = await searchParams;
  try {
    await requireOrgReader(org);
  } catch {
    return null;
  }
  await redirectIfTrialEnded(org);
  const key = decodeURIComponent(lineKey);
  const l = await lineView(org, key);
  if (!l) redirect(`/app/${org}/statements/pl`);
  const tab = l.statement === "trend" ? "kpi" : l.statement;
  const pri = sp.pri ?? sp.priority;
  const q = new URLSearchParams({ open: key, ...(isPriority(pri) ? { pri } : {}) });
  redirect(`/app/${org}/statements/${tab}?${q.toString()}#line-${encodeURIComponent(key)}`);
}
