/**
 * Value engine §1/§3: the refresh's "activity" step. Counts a year of bills, sales invoices and bank lines per account
 * (at most once every `refresh_days`), keeps manual journals up to date with If-Modified-Since, and (MJ_HISTORY=on)
 * samples journal History to spot ones an app made. Logs counts and ids only.
 */
import { and, eq, lt, max } from "drizzle-orm";
import { accountActivity as accountActivityT, manualJournalsLite, orgActivity, xeroConnections } from "@/db/schema";
import { adminDb, withOrg } from "@/lib/db/client";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { apps as catalogApps } from "@/lib/catalog/load";
import { valueConfig } from "@/lib/value/config";
import type { XeroClient } from "@/lib/xero/client";
import { activityBank, activityInvoices, journalCreator, manualJournals } from "@/lib/xero/activity";
import { accountActivity, classifyCreator, countByCode, emptyCounts, journalLines, overdueContacts, patternHash, type JournalLite } from "./aggregate";

export const MJ_SCOPE = "accounting.manualjournals.read";
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A year back from the as-at date (the day after, a year earlier). */
export function yearBefore(asAt: string): string {
  const d = new Date(asAt + "T00:00:00Z");
  d.setUTCFullYear(d.getUTCFullYear() - 1);
  d.setUTCDate(d.getUTCDate() + 1);
  return iso(d);
}

async function canReadJournals(orgId: string): Promise<boolean> {
  if (env().XERO_MODE === "fixtures") return true;
  const [c] = await (await adminDb()).select({ scopes: xeroConnections.scopes }).from(xeroConnections).where(eq(xeroConnections.orgId, orgId)).limit(1);
  return Boolean(c?.scopes.includes(MJ_SCOPE));
}

export type ActivityResult = { skipped: true; reason: string } | { skipped: false; accounts: number; journals: number; historyCalls: number; manualJournals: boolean };

export async function syncActivity(orgId: string, client: XeroClient, opts: { asAt: string; now?: Date; force?: boolean }): Promise<ActivityResult> {
  const cfg = valueConfig();
  const now = opts.now ?? new Date();
  const [meta] = await withOrg(orgId, (tx) => tx.select().from(orgActivity).where(eq(orgActivity.orgId, orgId)));
  if (!opts.force && meta && now.getTime() - meta.computedAt.getTime() < cfg.manual_journals.refresh_days * DAY) {
    return { skipped: true, reason: `Counted ${Math.floor((now.getTime() - meta.computedAt.getTime()) / DAY)} days ago` };
  }
  const since = yearBefore(opts.asAt);
  const sinceDate = new Date(since + "T00:00:00Z");
  const asAtDate = new Date(opts.asAt + "T23:59:59Z");

  // Bills, sales invoices and bank lines: a full year, counted and dropped.
  const counts = emptyCounts();
  let overdue = 0;
  for await (const page of activityInvoices(client, "ACCPAY", sinceDate)) for (const b of page) countByCode(counts.bills, b.LineItems);
  const sales: Parameters<typeof overdueContacts>[0] = [];
  for await (const page of activityInvoices(client, "ACCREC", sinceDate)) {
    for (const i of page) {
      countByCode(counts.sales, i.LineItems);
      sales.push({ Type: i.Type, Status: i.Status, AmountDue: i.AmountDue, DueDate: i.DueDate, Contact: i.Contact });
    }
  }
  overdue = overdueContacts(sales, asAtDate);
  sales.length = 0;
  for await (const page of activityBank(client, sinceDate)) for (const t of page) if (t.IsReconciled === false && t.Status !== "DELETED") countByCode(counts.bank, t.LineItems);

  // Manual journals: what we have, plus what changed since the newest one we saw.
  const mjOk = await canReadJournals(orgId);
  const { stored, cursor } = await withOrg(orgId, async (tx) => {
    const rows = await tx.select().from(manualJournalsLite).where(eq(manualJournalsLite.orgId, orgId));
    const [cur] = await tx.select({ c: max(manualJournalsLite.updatedUtc) }).from(manualJournalsLite).where(eq(manualJournalsLite.orgId, orgId));
    return { stored: rows, cursor: cur?.c ?? undefined };
  });
  const journals = new Map<string, JournalLite & { updatedUtc: Date | null; creatorCheckedFor: Date | null }>(
    stored.map((r) => [r.journalId, { journalId: r.journalId, date: r.date, status: r.status, patternHash: r.patternHash, lines: r.lines as JournalLite["lines"], creatorKind: r.creatorKind, creatorApp: r.creatorApp, updatedUtc: r.updatedUtc, creatorCheckedFor: r.creatorCheckedFor }]),
  );
  const changed = new Set<string>();
  if (mjOk) {
    for await (const page of manualJournals(client, sinceDate, cursor)) {
      for (const j of page) {
        const prev = journals.get(j.ManualJournalID);
        const updated = j.UpdatedDateUTC ?? null;
        const same = prev && prev.updatedUtc && updated && prev.updatedUtc.getTime() === updated.getTime();
        journals.set(j.ManualJournalID, {
          journalId: j.ManualJournalID,
          date: iso(j.Date),
          status: j.Status,
          patternHash: patternHash(j.Narration), // the narration itself is dropped here
          lines: journalLines(j.JournalLines),
          creatorKind: same ? prev!.creatorKind : null,
          creatorApp: same ? prev!.creatorApp : null,
          updatedUtc: updated,
          creatorCheckedFor: same ? prev!.creatorCheckedFor : null,
        });
        changed.add(j.ManualJournalID);
      }
    }
  }

  const appNames = catalogApps().map((a) => ({ id: a.id, name: a.name }));
  const appIdOf = (name: string) => appNames.find((a) => a.name.toLowerCase() === name.toLowerCase())?.id ?? null;
  const all = () => [...journals.values()];

  // History: sample recent journals on the accounts that look manual, cached by id + updated time.
  let historyCalls = 0;
  if (mjOk && env().MJ_HISTORY === "on") {
    const patterns = env()
      .MJ_APP_PATTERNS.split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => new RegExp(s, "i"));
    const prelim = accountActivity({ journals: all(), counts, since, recurringMinMonths: cfg.manual_journals.recurring_min_months, appIdOf });
    const candidates = prelim.filter((a) => a.mjCount12m >= cfg.manual_journals.flag_min_count_12m || a.mjRecurringPatterns > 0).map((a) => a.code);
    outer: for (const code of candidates) {
      const recent = all()
        .filter((j) => j.status === "POSTED" && j.date >= since && j.lines.some((l) => l.code === code))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, cfg.manual_journals.history_sample_per_account);
      for (const j of recent) {
        if (j.creatorKind && j.creatorCheckedFor && j.updatedUtc && j.creatorCheckedFor.getTime() === j.updatedUtc.getTime()) continue;
        if (historyCalls >= cfg.manual_journals.history_cap_per_sync) break outer;
        historyCalls++;
        const c = classifyCreator(await journalCreator(client, j.journalId), appNames, patterns);
        j.creatorKind = c.kind;
        j.creatorApp = c.app;
        j.creatorCheckedFor = j.updatedUtc ?? new Date(0);
        changed.add(j.journalId);
      }
    }
  }

  const activity = accountActivity({ journals: all(), counts, since, recurringMinMonths: cfg.manual_journals.recurring_min_months, appIdOf });
  await withOrg(orgId, async (tx) => {
    for (const id of changed) {
      const j = journals.get(id)!;
      const row = { orgId, journalId: j.journalId, date: j.date, status: j.status, patternHash: j.patternHash, lines: j.lines, updatedUtc: j.updatedUtc, creatorKind: j.creatorKind, creatorApp: j.creatorApp, creatorCheckedFor: j.creatorCheckedFor };
      const { orgId: _o, journalId: _j, ...set } = row;
      void _o;
      void _j;
      await tx.insert(manualJournalsLite).values(row).onConflictDoUpdate({ target: [manualJournalsLite.orgId, manualJournalsLite.journalId], set });
    }
    await tx.delete(manualJournalsLite).where(and(eq(manualJournalsLite.orgId, orgId), lt(manualJournalsLite.date, since)));
    await tx.delete(accountActivityT).where(eq(accountActivityT.orgId, orgId));
    if (activity.length)
      await tx.insert(accountActivityT).values(
        activity.map(({ code, ...data }) => ({ orgId, code, data, computedAt: now })),
      );
    const detail = { since, as_at: opts.asAt, accounts: activity.length, journals: journals.size, history_calls: historyCalls, manual_journals: mjOk };
    await tx.insert(orgActivity).values({ orgId, computedAt: now, overdueContacts: overdue, detail }).onConflictDoUpdate({ target: orgActivity.orgId, set: { computedAt: now, overdueContacts: overdue, detail } });
  });
  log.info({ orgId, accounts: activity.length, journals: journals.size, historyCalls, manualJournals: mjOk }, "activity counted");
  return { skipped: false, accounts: activity.length, journals: journals.size, historyCalls, manualJournals: mjOk };
}
