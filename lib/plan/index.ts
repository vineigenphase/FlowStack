/**
 * Value engine §4: free trial sees KPI lines only. Enforced on the server, on every read path (API and pages):
 * a trial gets KPI (trend) lines with their recommendations, and only counts for the P&L, balance sheet and cash flow.
 *
 * The plan is read on every request, so changing it takes effect on the next request with no re-sync.
 * A design partner or an active (or trialing) Stripe subscription counts as `business` unless the org is `group`.
 */
import { desc, eq } from "drizzle-orm";
import { orgs, subscriptions } from "@/db/schema";
import { adminDb } from "@/lib/db/client";

export type PlanKey = "trial" | "business" | "group";
export const TRIAL_DAYS = 14;
/** The statements a trial can see in full. KPI lines are the trend signals (debtor days, creditor days, …). */
export const TRIAL_KINDS = new Set(["trend"]);

export function effectivePlan(o: { plan: PlanKey; designPartner: boolean; sample?: boolean }, subStatus: string | null): PlanKey {
  if (o.plan === "group") return "group";
  // Sample businesses (labelled as sample, used by /demo) show the whole product.
  if (o.designPartner || o.sample) return "business";
  if (subStatus === "active" || subStatus === "trialing" || subStatus === "design_partner") return "business";
  return o.plan;
}

export async function planOf(orgId: string): Promise<PlanKey> {
  const db = await adminDb();
  const [o] = await db.select({ plan: orgs.plan, designPartner: orgs.designPartner, sample: orgs.sample }).from(orgs).where(eq(orgs.id, orgId));
  if (!o) return "trial";
  const [s] = await db.select({ status: subscriptions.status }).from(subscriptions).where(eq(subscriptions.orgId, orgId)).orderBy(desc(subscriptions.updatedAt)).limit(1);
  return effectivePlan(o, s?.status ?? null);
}

/** Can this plan see this statement kind's lines and recommendations? */
export const canSee = (plan: PlanKey, kind: string) => plan !== "trial" || TRIAL_KINDS.has(kind);

/** On first connection: a 14-day trial from now (only if the business has no trial end yet). */
export function trialEnd(from: Date): Date {
  return new Date(from.getTime() + TRIAL_DAYS * 86_400_000);
}
