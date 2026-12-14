/**
 * Customer rights (SECURITY-BUILD Â§6, UK GDPR arts 15, 17 and 20).
 *
 * - exportOrgData: "Download my data" in Settings. JSON of what FlowStack holds for one business: its settings, the
 *   flags we raised, the answers and feedback people gave, apps detected and marked installed, reviews, quote
 *   requests, check-ins, subscription status and connection status. Never tokens. Not the Xero ledger itself (it
 *   stays in Xero) or our working copies of it (statements, trial balance, supplier spend), which are rebuilt from Xero.
 * - deleteAccount: "Delete my account and data". Done at once, inside the request, so always within the 24 hours the
 *   privacy page promises. Every business where this person is the only member: Xero access revoked (disconnectOrg),
 *   Stripe subscription cancelled, the business deleted (ON DELETE CASCADE). Practices where they're the only member:
 *   deleted. Businesses and practices other people share: their membership goes, and their user id is removed from
 *   what they wrote there (the answers stay, unattributed, because they're the business's). Then the user row
 *   (sessions cascade, so every browser is signed out). One audit row: actor = their user id, which the audit log
 *   keeps for at least 13 months (S8) as a pseudonymous id: the email that matched it is gone with the user row.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import type Stripe from "stripe";
import {
  appStatusAnswers,
  cashflowAcceptances,
  checkins,
  contributions,
  detectedApps,
  firmInvites,
  firmMembers,
  firmOrgs,
  firms,
  flagFeedback,
  flags,
  installs,
  lineOverrides,
  orgEssentials,
  orgMembers,
  orgs,
  proposals,
  quoteRequests,
  reviews,
  rewardLedger,
  shortlist,
  subscriptions,
  users,
  waitlist,
  xeroConnections,
} from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { audit } from "@/lib/audit";
import { disconnectOrg } from "@/lib/auth/connect";
import { cancelSubscriptionsFor } from "@/lib/billing";

export const EXPORT_VERSION = 1;

/** What the person types to delete their account. Checked on the server, so a stray POST can't delete anything. */
export const CONFIRM_WORD = "DELETE";

/** What the export leaves out, and why: shown in the file itself so nobody has to guess. */
export const NOT_INCLUDED = [
  "Your Xero ledger itself: it stays in Xero, and you can export it there.",
  "Our working copies of Xero reports (statements, trial balance, supplier spend): they're rebuilt from Xero on each refresh.",
  "Xero access tokens: secrets, never exported.",
  "Security records (sign-in history, audit log): ask us at the address on the privacy page and we'll send what relates to you.",
];

/** One business's data, as plain JSON. Read on the owner connection, every query filtered by org_id. */
export async function exportOrgData(orgId: string, now = new Date()) {
  const db = await adminDb();
  const [org] = await db.select().from(orgs).where(eq(orgs.id, orgId));
  if (!org) return null;
  const byOrg = <T extends { orgId: unknown }>(t: T) => eq(t.orgId as never, orgId);
  const [connections, members, flagRows, feedback, overrides, answers, detected, essentials, shortlisted, installed, checks, reviewRows, quotes, acceptances, subs] =
    await Promise.all([
      db
        .select({ tenantId: xeroConnections.tenantId, status: xeroConnections.status, scopes: xeroConnections.scopes, updatedAt: xeroConnections.updatedAt, disconnectedAt: xeroConnections.disconnectedAt })
        .from(xeroConnections)
        .where(byOrg(xeroConnections)),
      db.select({ email: users.email, role: orgMembers.role }).from(orgMembers).innerJoin(users, eq(users.id, orgMembers.userId)).where(byOrg(orgMembers)),
      db.select().from(flags).where(byOrg(flags)),
      db.select().from(flagFeedback).where(byOrg(flagFeedback)),
      db.select().from(lineOverrides).where(byOrg(lineOverrides)),
      db.select().from(appStatusAnswers).where(byOrg(appStatusAnswers)),
      db.select().from(detectedApps).where(byOrg(detectedApps)),
      db.select().from(orgEssentials).where(byOrg(orgEssentials)),
      db.select().from(shortlist).where(byOrg(shortlist)),
      db.select().from(installs).where(byOrg(installs)),
      db.select().from(checkins).where(byOrg(checkins)),
      db.select().from(reviews).where(byOrg(reviews)),
      db.select().from(quoteRequests).where(byOrg(quoteRequests)),
      db.select().from(cashflowAcceptances).where(byOrg(cashflowAcceptances)),
      db.select({ plan: subscriptions.plan, status: subscriptions.status, currentPeriodEnd: subscriptions.currentPeriodEnd }).from(subscriptions).where(byOrg(subscriptions)),
    ]);
  return {
    format: "flowstack-export",
    version: EXPORT_VERSION,
    exportedAt: now.toISOString(),
    business: {
      id: org.id,
      name: org.name,
      baseCurrency: org.baseCurrency,
      country: org.country,
      financialYearEnd: { month: org.fyEndMonth, day: org.fyEndDay },
      booksThrough: org.booksThrough,
      createdAt: org.createdAt,
    },
    settings: {
      industry: org.industry,
      markets: org.markets,
      includeCurrentMonth: org.includeCurrentMonth,
      digestOptIn: org.digestOptIn,
      sharePrices: org.sharePrices,
      askAi: org.askAi,
    },
    members,
    xeroConnections: connections,
    subscription: subs[0] ?? null,
    flags: flagRows,
    flagFeedback: feedback,
    lineOverrides: overrides,
    appAnswers: answers,
    detectedApps: detected,
    essentials,
    shortlist: shortlisted,
    installs: installed,
    checkins: checks,
    reviews: reviewRows,
    quoteRequests: quotes,
    cashflowAcceptances: acceptances,
    notIncluded: NOT_INCLUDED,
  };
}

export type DeleteResult = { orgsDeleted: number; orgsLeft: number; firmsDeleted: number; firmsLeft: number; stripeCancelled: number; stripeFailed: number };

/**
 * Delete this person and everything only they hold. Xero access is revoked and Stripe cancelled first, best effort
 * (a failure is audited, and the deletion still happens: we never keep data because a third party was down).
 */
export async function deleteAccount(userId: string, deps: { req?: Request; fetchImpl?: typeof fetch; stripe?: Stripe } = {}): Promise<DeleteResult | null> {
  const db = await adminDb();
  const [user] = await db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, userId));
  if (!user) return null;

  const myOrgs = (await db.select({ id: orgMembers.orgId }).from(orgMembers).where(eq(orgMembers.userId, userId))).map((r) => r.id);
  const myFirms = (await db.select({ id: firmMembers.firmId }).from(firmMembers).where(eq(firmMembers.userId, userId))).map((r) => r.id);
  const sharedOrgs = new Set(
    myOrgs.length
      ? (await db.selectDistinct({ id: orgMembers.orgId }).from(orgMembers).where(and(inArray(orgMembers.orgId, myOrgs), ne(orgMembers.userId, userId)))).map((r) => r.id)
      : [],
  );
  const sharedFirms = new Set(
    myFirms.length
      ? (await db.selectDistinct({ id: firmMembers.firmId }).from(firmMembers).where(and(inArray(firmMembers.firmId, myFirms), ne(firmMembers.userId, userId)))).map((r) => r.id)
      : [],
  );
  const soleOrgs = myOrgs.filter((id) => !sharedOrgs.has(id));
  const soleFirms = myFirms.filter((id) => !sharedFirms.has(id));

  for (const orgId of soleOrgs) await disconnectOrg(orgId, { actor: userId, req: deps.req, fetchImpl: deps.fetchImpl });
  const stripe = await cancelSubscriptionsFor({ orgIds: soleOrgs, firmIds: soleFirms }, { stripe: deps.stripe });

  await db.transaction(async (tx) => {
    if (soleOrgs.length) await tx.delete(orgs).where(inArray(orgs.id, soleOrgs));
    if (soleFirms.length) {
      await tx.delete(subscriptions).where(inArray(subscriptions.firmId, soleFirms));
      await tx.delete(firms).where(inArray(firms.id, soleFirms));
    }
    // What they wrote in businesses and practices other people keep: the rows stay (they're the business's), unattributed.
    await tx.update(flagFeedback).set({ userId: null }).where(eq(flagFeedback.userId, userId));
    await tx.update(lineOverrides).set({ userId: null }).where(eq(lineOverrides.userId, userId));
    await tx.update(appStatusAnswers).set({ userId: null }).where(eq(appStatusAnswers.userId, userId));
    await tx.update(reviews).set({ userId: null }).where(eq(reviews.userId, userId));
    await tx.update(shortlist).set({ addedBy: null }).where(eq(shortlist.addedBy, userId));
    await tx.update(installs).set({ createdBy: null }).where(eq(installs.createdBy, userId));
    // A quote request carries the email they gave for vendor replies: remove it along with them.
    await tx.update(quoteRequests).set({ createdBy: null, replyTo: "" }).where(eq(quoteRequests.createdBy, userId));
    await tx.update(firmOrgs).set({ addedBy: null }).where(eq(firmOrgs.addedBy, userId));
    await tx.update(firmInvites).set({ createdBy: null }).where(eq(firmInvites.createdBy, userId));
    await tx.update(firmInvites).set({ usedBy: null }).where(eq(firmInvites.usedBy, userId));
    await tx.update(proposals).set({ createdBy: null }).where(eq(proposals.createdBy, userId));
    await tx.delete(rewardLedger).where(eq(rewardLedger.userId, userId));
    await tx.delete(contributions).where(eq(contributions.userId, userId));
    await tx.delete(waitlist).where(eq(waitlist.email, user.email));
    // Sessions, org and firm memberships go with the user row (ON DELETE CASCADE).
    await tx.delete(users).where(eq(users.id, userId));
    await audit(
      {
        actor: userId,
        action: "account.deleted",
        outcome: "success",
        source: "settings",
        req: deps.req,
        detail: {
          orgs_deleted: soleOrgs.length,
          orgs_left: myOrgs.length - soleOrgs.length,
          firms_deleted: soleFirms.length,
          firms_left: myFirms.length - soleFirms.length,
          stripe_cancelled: stripe.cancelled,
          stripe_failed: stripe.failed,
        },
      },
      tx as never,
    );
    for (const orgId of soleOrgs) {
      await audit({ actor: userId, action: "org.data_deleted", outcome: "success", orgId, source: "settings", reason: "account_deleted" }, tx as never);
    }
  });

  return {
    orgsDeleted: soleOrgs.length,
    orgsLeft: myOrgs.length - soleOrgs.length,
    firmsDeleted: soleFirms.length,
    firmsLeft: myFirms.length - soleFirms.length,
    stripeCancelled: stripe.cancelled,
    stripeFailed: stripe.failed,
  };
}
