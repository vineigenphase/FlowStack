/**
 * Value engine §1/§3: turn a year of bills, sales invoices, bank lines and manual journals into counts per account.
 * Pure. Narrations are reduced to a hash of their normalised pattern here and never kept.
 */
import { createHash } from "node:crypto";
import type { AccountActivity } from "@/lib/value/hours";

const MONTHS = /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/g;

/** Lowercase, drop dates, month names, numbers and punctuation; null when nothing is left. */
export function normaliseNarration(s: string): string | null {
  const t = s
    .toLowerCase()
    .replace(/\d{1,4}[/.-]\d{1,2}([/.-]\d{1,4})?/g, " ")
    .replace(MONTHS, " ")
    .replace(/\b(q[1-4]|fy|ytd|wk|week)\b/g, " ")
    .replace(/[0-9]+/g, " ")
    .replace(/[^a-z]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return t || null;
}

export const patternHash = (narration: string) => {
  const n = normaliseNarration(narration);
  return n ? createHash("sha256").update(n).digest("hex").slice(0, 16) : null;
};

/** What we keep per manual journal (manual_journals_lite). */
export type JournalLite = {
  journalId: string;
  date: string; // YYYY-MM-DD
  status: string;
  patternHash: string | null;
  lines: { code: string; abs: number }[];
  creatorKind: "app" | "person" | "unknown" | null;
  creatorApp: string | null;
};

/** Journal lines per account code: one entry per code, summed. */
export function journalLines(lines: { AccountCode?: string; LineAmount?: number }[]): JournalLite["lines"] {
  const by = new Map<string, number>();
  for (const l of lines) if (l.AccountCode) by.set(l.AccountCode, (by.get(l.AccountCode) ?? 0) + Math.abs(l.LineAmount ?? 0));
  return [...by].map(([code, abs]) => ({ code, abs: Math.round(abs * 100) / 100 }));
}

export type Counts = {
  bills: Map<string, number>;
  sales: Map<string, number>;
  bank: Map<string, number>;
};
export const emptyCounts = (): Counts => ({ bills: new Map(), sales: new Map(), bank: new Map() });

/** Count each document once per account code it touches. */
export function countByCode(into: Map<string, number>, lines: { AccountCode?: string }[]) {
  for (const code of new Set(lines.map((l) => l.AccountCode).filter((c): c is string => !!c))) into.set(code, (into.get(code) ?? 0) + 1);
}

const POSTED = new Set(["POSTED"]);

export function accountActivity(input: { journals: JournalLite[]; counts: Counts; since: string; recurringMinMonths: number; appIdOf: (name: string) => string | null }): AccountActivity[] {
  const journals = input.journals.filter((j) => POSTED.has(j.status) && j.date >= input.since);
  const codes = new Set<string>([...input.counts.bills.keys(), ...input.counts.sales.keys(), ...input.counts.bank.keys()]);
  for (const j of journals) for (const l of j.lines) codes.add(l.code);

  const out: AccountActivity[] = [];
  for (const code of [...codes].sort()) {
    const js = journals.filter((j) => j.lines.some((l) => l.code === code));
    const months = new Set(js.map((j) => j.date.slice(0, 7)));
    const byPattern = new Map<string, JournalLite[]>();
    for (const j of js) if (j.patternHash) byPattern.set(j.patternHash, [...(byPattern.get(j.patternHash) ?? []), j]);
    const recurring = [...byPattern.values()].filter((g) => new Set(g.map((j) => j.date.slice(0, 7))).size >= input.recurringMinMonths);
    const checked = js.filter((j) => j.creatorKind === "app" || j.creatorKind === "person");
    const byApp = new Map<string, number>();
    for (const j of checked) if (j.creatorKind === "app" && j.creatorApp) byApp.set(j.creatorApp, (byApp.get(j.creatorApp) ?? 0) + 1);
    const top = [...byApp].sort((a, b) => b[1] - a[1])[0];
    out.push({
      code,
      mjCount12m: js.length,
      mjMonthsActive: months.size,
      mjValue12m: Math.round(js.reduce((t, j) => t + j.lines.filter((l) => l.code === code).reduce((s, l) => s + l.abs, 0), 0) * 100) / 100,
      mjRecurringPatterns: recurring.length,
      mjInRecurring: recurring.reduce((t, g) => t + g.length, 0),
      bills12m: input.counts.bills.get(code) ?? 0,
      salesInvoices12m: input.counts.sales.get(code) ?? 0,
      bankLines12m: input.counts.bank.get(code) ?? 0,
      automatedBy: top && checked.length ? { name: top[0], appId: input.appIdOf(top[0]), share: Math.round((top[1] / checked.length) * 100) / 100 } : null,
    });
  }
  return out;
}

/**
 * Who created a journal, from the History `User` field. Owner action: check in the Xero demo company what the field
 * shows for API-created journals vs ones made in Xero before relying on this (MJ_HISTORY stays off until then).
 */
export function classifyCreator(user: string | null, appNames: { id: string; name: string }[], appPatterns: RegExp[]): { kind: "app" | "person" | "unknown"; app: string | null } {
  if (!user) return { kind: "unknown", app: null };
  const u = user.toLowerCase();
  const hit = appNames.find((a) => a.name.length >= 3 && u.includes(a.name.toLowerCase()));
  if (hit) return { kind: "app", app: hit.name };
  if (appPatterns.some((p) => p.test(user))) return { kind: "app", app: user };
  return { kind: "person", app: null };
}

/** Distinct debtor contacts with money overdue at `asAt`. */
export function overdueContacts(invoices: { Type: string; Status: string; AmountDue?: number; DueDate?: Date; Contact?: { ContactID?: string } }[], asAt: Date): number {
  const ids = new Set<string>();
  for (const i of invoices) if (i.Type === "ACCREC" && i.Status === "AUTHORISED" && (i.AmountDue ?? 0) > 0 && i.DueDate && i.DueDate < asAt && i.Contact?.ContactID) ids.add(i.Contact.ContactID);
  return ids.size;
}
