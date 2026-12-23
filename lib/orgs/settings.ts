/** Per-business settings a user can change: industry (playbooks, peer matching), markets, and price-sharing consent. */
import { eq } from "drizzle-orm";
import { z } from "zod";
import { auditLog, orgs } from "@/db/schema";
import { adminDb, withOrg } from "@/lib/db/client";
import { recordObservations } from "@/lib/prices";
import { audit } from "@/lib/audit";

export const INDUSTRIES = [
  { key: "ecommerce", label: "Ecommerce" },
  { key: "saas", label: "SaaS and software" }, // v1.1 P (was saas_tech; migration 0013 renames stored values)
  { key: "hospitality", label: "Hospitality" },
  { key: "retail", label: "Retail" },
  { key: "professional_services", label: "Professional services" },
  { key: "construction_trades", label: "Construction and trades" },
  { key: "manufacturing", label: "Manufacturing" },
  { key: "wholesale", label: "Wholesale and distribution" },
  { key: "healthcare", label: "Healthcare" },
  { key: "charity", label: "Charity and non-profit" },
  { key: "other", label: "Other" },
] as const;
export const industryLabel = (k: string | null) => INDUSTRIES.find((i) => i.key === k)?.label ?? null;

export const SettingsInput = z.object({
  industry: z.enum(INDUSTRIES.map((i) => i.key) as [string, ...string[]]).nullable().optional(),
  markets: z.array(z.enum(["UK", "US", "CA", "AU"])).min(1).optional(),
  sharePrices: z.boolean().optional(),
  askAi: z.boolean().optional(),
  /** UI-SPEC §5.4: include the month in progress (off = the last full month). Takes effect on the next refresh. */
  includeCurrentMonth: z.boolean().optional(),
  /** Round-2 3d: monthly digest a week before billing. */
  digestOptIn: z.boolean().optional(),
  /** Value engine §2: "we're planning to hire in finance" turns on the avoided-hire headline. */
  planningHire: z.boolean().optional(),
});

export async function getSettings(orgId: string) {
  const [o] = await withOrg(orgId, (tx) => tx.select().from(orgs).where(eq(orgs.id, orgId)));
  return o ? { industry: o.industry, markets: o.markets, sharePrices: o.sharePrices, askAi: o.askAi, digestOptIn: o.digestOptIn, planningHire: o.planningHire, sample: o.sample } : null;
}

/** Saves settings. Consent changes are audited and take effect on peer prices at once (rows written or deleted). */
export async function saveSettings(orgId: string, userId: string, input: z.infer<typeof SettingsInput>) {
  const before = await getSettings(orgId);
  const set: Partial<typeof orgs.$inferInsert> = {};
  if (input.industry !== undefined) set.industry = input.industry;
  if (input.markets) set.markets = input.markets;
  if (input.sharePrices !== undefined) set.sharePrices = input.sharePrices;
  if (input.askAi !== undefined) set.askAi = input.askAi;
  if (input.includeCurrentMonth !== undefined) set.includeCurrentMonth = input.includeCurrentMonth;
  if (input.digestOptIn !== undefined) set.digestOptIn = input.digestOptIn;
  if (input.planningHire !== undefined) set.planningHire = input.planningHire;
  if (Object.keys(set).length) await withOrg(orgId, (tx) => tx.update(orgs).set(set).where(eq(orgs.id, orgId)));
  if (input.sharePrices !== undefined && input.sharePrices !== before?.sharePrices) {
    const db = await adminDb();
    await db.insert(auditLog).values({ actor: userId, action: input.sharePrices ? "share_prices.on" : "share_prices.off", target: { org_id: orgId } });
  }
  if (input.askAi !== undefined && input.askAi !== before?.askAi) {
    const db = await adminDb();
    await db.insert(auditLog).values({ actor: userId, action: input.askAi ? "ask_ai.on" : "ask_ai.off", target: { org_id: orgId } });
  }
  if (input.digestOptIn !== undefined && input.digestOptIn !== before?.digestOptIn) {
    const db = await adminDb();
    await db.insert(auditLog).values({ actor: userId, action: input.digestOptIn ? "digest.on" : "digest.off", target: { org_id: orgId } });
  }
  // SECURITY-BUILD §5.1: other settings changes, by key only (consent changes have their own events above).
  const changed = [
    input.industry !== undefined && input.industry !== before?.industry ? "industry" : null,
    input.markets && before && input.markets.slice().sort().join() !== before.markets.slice().sort().join() ? "markets" : null,
    input.includeCurrentMonth !== undefined ? "include_current_month" : null,
    input.planningHire !== undefined && input.planningHire !== before?.planningHire ? "planning_hire" : null,
  ].filter(Boolean);
  if (changed.length) await audit({ actor: userId, action: "org.settings_changed", outcome: "success", orgId, source: "settings", detail: { keys: changed } });
  if (input.sharePrices !== undefined || input.industry !== undefined) await recordObservations(orgId);
  // Markets decide which apps are candidates: re-rank from stored figures (no Xero calls).
  if (input.markets && before && input.markets.slice().sort().join() !== before.markets.slice().sort().join()) {
    const { recompute } = await import("@/lib/sync/refresh");
    await recompute(orgId);
  }
  return getSettings(orgId);
}
