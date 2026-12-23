/**
 * Value engine §1/§3: the extra read-only calls behind manual hours. Rows are yielded, counted and dropped; only
 * counts (and, for manual journals, a pattern hash and per-account amounts) are kept (lib/activity).
 *
 *   /Invoices ACCPAY with line items   bills per account
 *   /Invoices ACCREC with line items   sales invoices per account, overdue debtor contacts
 *   /BankTransactions                  unreconciled bank lines per account
 *   /ManualJournals                    scope accounting.manualjournals.read; paged; Date filter; If-Modified-Since
 *   /ManualJournals/{id}/History       who created a journal (only with MJ_HISTORY=on)
 * Never /Journals (restricted, needs Xero's approval).
 */
import { z } from "zod";
import type { XeroClient } from "./client";
import { XeroHttpError } from "./client";
import { PAGE_SIZE } from "./endpoints";
import { XeroDate } from "./schemas";

const dt = (d: Date) => `DateTime(${d.getUTCFullYear()},${d.getUTCMonth() + 1},${d.getUTCDate()})`;
/** Xero's default page is 100 rows: a shorter page is the last one (as in endpoints.ts). */
const LAST_PAGE_BELOW = 100;

const Line = z.object({ AccountCode: z.string().optional(), LineAmount: z.number().optional() }).passthrough();

export const ActivityInvoices = z.object({
  Invoices: z.array(
    z.object({
      InvoiceID: z.string(),
      Type: z.string(),
      Status: z.string(),
      Date: XeroDate,
      DueDate: XeroDate.optional(),
      AmountDue: z.number().optional(),
      Contact: z.object({ ContactID: z.string().optional() }).passthrough().optional(),
      LineItems: z.array(Line).optional().default([]),
    }),
  ),
});
export type ActivityInvoice = z.infer<typeof ActivityInvoices>["Invoices"][number];

export const ActivityBank = z.object({
  BankTransactions: z.array(
    z.object({
      BankTransactionID: z.string(),
      Status: z.string().optional(),
      IsReconciled: z.boolean().optional(),
      Date: XeroDate,
      LineItems: z.array(Line).optional().default([]),
    }),
  ),
});
export type ActivityBankTxn = z.infer<typeof ActivityBank>["BankTransactions"][number];

export const ManualJournalsResponse = z.object({
  ManualJournals: z.array(
    z.object({
      ManualJournalID: z.string(),
      Date: XeroDate,
      Status: z.string(),
      Narration: z.string().optional().default(""),
      UpdatedDateUTC: XeroDate.optional(),
      JournalLines: z.array(z.object({ AccountCode: z.string().optional(), LineAmount: z.number().optional() }).passthrough()).optional().default([]),
    }),
  ),
});
export type ManualJournal = z.infer<typeof ManualJournalsResponse>["ManualJournals"][number];

export const HistoryResponse = z.object({
  HistoryRecords: z.array(z.object({ Changes: z.string().optional(), User: z.string().optional(), DateUTC: z.string().optional() }).passthrough()).optional().default([]),
});

function must(res: { status: number; json: unknown }, key: string) {
  if (res.status !== 200 || res.json === null) throw new XeroHttpError(res.status, key, "no data");
  return res.json;
}

/** Invoices of one type since `since`, with line items (no summaryOnly), one page at a time. 404 on page 1 = none. */
export async function* activityInvoices(c: XeroClient, type: "ACCPAY" | "ACCREC", since: Date): AsyncGenerator<ActivityInvoice[]> {
  const key = type === "ACCPAY" ? "activity-bills" : "activity-sales";
  for (let page = 1; ; page++) {
    const r = await c.get({ key, path: "/Invoices", page, query: { where: `Type=="${type}" AND Date>=${dt(since)}`, Statuses: "AUTHORISED,PAID", pageSize: String(PAGE_SIZE) } });
    if (r.status === 404) return;
    const list = ActivityInvoices.parse(must(r, key)).Invoices;
    if (list.length) yield list;
    if (list.length < LAST_PAGE_BELOW) return;
  }
}

/** All bank transactions since `since` (spend and receive), one page at a time. */
export async function* activityBank(c: XeroClient, since: Date): AsyncGenerator<ActivityBankTxn[]> {
  for (let page = 1; ; page++) {
    const r = await c.get({ key: "activity-bank", path: "/BankTransactions", page, query: { where: `Date>=${dt(since)}`, pageSize: String(PAGE_SIZE) } });
    if (r.status === 404) return;
    const list = ActivityBank.parse(must(r, "activity-bank")).BankTransactions;
    if (list.length) yield list;
    if (list.length < LAST_PAGE_BELOW) return;
  }
}

/** Manual journals dated on or after `since`; with `ifModifiedSince`, only those changed since then. */
export async function* manualJournals(c: XeroClient, since: Date, ifModifiedSince?: Date): AsyncGenerator<ManualJournal[]> {
  for (let page = 1; ; page++) {
    const r = await c.get({ key: "manualjournals", path: "/ManualJournals", page, ifModifiedSince, query: { where: `Date>=${dt(since)}`, pageSize: String(PAGE_SIZE) } });
    if (r.notModified || r.status === 404) return;
    const list = ManualJournalsResponse.parse(must(r, "manualjournals")).ManualJournals;
    if (list.length) yield list;
    if (list.length < LAST_PAGE_BELOW) return;
  }
}

/** Who created one journal: the `User` on its "Created" history record (null when Xero doesn't say). */
export async function journalCreator(c: XeroClient, id: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error("bad ManualJournalID");
  const r = await c.get({ key: `manualjournal-history-${id}`, path: `/ManualJournals/${id}/History` });
  if (r.status === 404) return null;
  const recs = HistoryResponse.parse(must(r, "manualjournal-history")).HistoryRecords;
  const created = recs.find((h) => /created/i.test(h.Changes ?? "")) ?? recs[recs.length - 1];
  return created?.User?.trim() || null;
}
