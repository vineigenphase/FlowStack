/**
 * Value engine §1: manual hours a month per flagged line, from the account's activity signals (lib/activity).
 * Pure. Minutes per item, the cap and the hours-saved floor come from catalog/value.yaml (server only).
 *
 *   manual_hours_month = Σ items_12m × minutes / 12 / 60          (journals, bills, sales invoices, bank lines)
 *                      + recurring patterns × 90 min / 60          (a recurring journal isn't also counted at 20 min)
 *                      + overdue debtor contacts × 10 min / 60
 *   capped at 40 h a month per account (debug output says so)
 *   hours_saved_month  = min(manual, manual × (0.35 + 0.65 × job_fit)), to the nearest 0.5
 *
 * job_fit is engine v2's job sub-score (category, functions, keywords, industry), 0–1 (phase-0-report decision 4).
 */
import type { SignalKey, ValueConfig } from "./config";

/** Per account code, counts over the last 12 months. Never narrations or amounts beyond mjValue12m. */
export type AccountActivity = {
  code: string;
  mjCount12m: number;
  mjMonthsActive: number;
  mjValue12m: number;
  /** Distinct narration patterns seen in ≥ recurring_min_months months (hashes only are stored). */
  mjRecurringPatterns: number;
  /** Journals that belong to those recurring patterns (counted as schedules, not at 20 min each). */
  mjInRecurring: number;
  bills12m: number;
  salesInvoices12m: number;
  bankLines12m: number;
  /** Set when manual-journal History shows an app created some of them (MJ_HISTORY=on). */
  automatedBy: { name: string; appId: string | null; share: number } | null;
};

export type OrgActivity = { overdueContacts: number; byCode: Map<string, AccountActivity> };

export type LineRef = { kind: "pl" | "bs" | "cf" | "trend"; lineKey: string; code: string | null; category: string | null };

export type ManualHours = {
  hours: number;
  capped: boolean;
  /** Hours a month per signal, before the cap (debug output). */
  parts: Partial<Record<SignalKey, number>>;
  /** What the UI can say as evidence, e.g. manual journals posted to the account. */
  evidence: { manualJournals12m: number; recurring: boolean; automatedBy: AccountActivity["automatedBy"] } | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function fromAccount(a: AccountActivity, cfg: ValueConfig, only?: SignalKey[]): Partial<Record<SignalKey, number>> {
  const m = cfg.hours.minutes;
  const counts = (k: SignalKey) => !only || only.includes(k);
  const perMonth = (n: number, min: number) => (n * min) / 12 / 60;
  const automated = a.automatedBy ? Math.min(1, Math.max(0, a.automatedBy.share)) : 0;
  const parts: Partial<Record<SignalKey, number>> = {};
  if (counts("manual_journal")) parts.manual_journal = perMonth(Math.max(0, a.mjCount12m - a.mjInRecurring), m.manual_journal) * (1 - automated);
  if (counts("recurring_schedule")) parts.recurring_schedule = ((a.mjRecurringPatterns * m.recurring_schedule_month) / 60) * (1 - automated);
  if (counts("bill")) parts.bill = perMonth(a.bills12m, m.bill);
  if (counts("sales_invoice")) parts.sales_invoice = perMonth(a.salesInvoices12m, m.sales_invoice);
  if (counts("bank_line")) parts.bank_line = perMonth(a.bankLines12m, m.bank_line);
  return parts;
}

function add(into: Partial<Record<SignalKey, number>>, from: Partial<Record<SignalKey, number>>) {
  for (const [k, v] of Object.entries(from) as [SignalKey, number][]) into[k] = (into[k] ?? 0) + v;
}

/** Manual hours a month for one line, or null when there's no activity to go on. */
export function manualHours(line: LineRef, act: OrgActivity, cfg: ValueConfig): ManualHours | null {
  const parts: Partial<Record<SignalKey, number>> = {};
  let evidence: ManualHours["evidence"] = null;
  if (line.kind === "trend") {
    const only = cfg.hours.trends[line.lineKey.replace(/^trend:/, "")];
    if (!only?.length) return null;
    for (const a of act.byCode.values()) add(parts, fromAccount(a, cfg, only));
    if (only.includes("overdue_contact")) parts.overdue_contact = (act.overdueContacts * cfg.hours.minutes.overdue_contact_month) / 60;
  } else {
    const a = line.code ? act.byCode.get(line.code) : undefined;
    if (a) {
      add(parts, fromAccount(a, cfg));
      evidence = { manualJournals12m: a.mjCount12m, recurring: a.mjRecurringPatterns > 0, automatedBy: a.automatedBy };
    }
    if (line.category === "trade_debtors") parts.overdue_contact = (act.overdueContacts * cfg.hours.minutes.overdue_contact_month) / 60;
  }
  const total = Object.values(parts).reduce((t, v) => t + v, 0);
  if (!(total > 0)) return evidence && evidence.manualJournals12m ? { hours: 0, capped: false, parts: {}, evidence } : null;
  const cap = cfg.hours.cap_per_account_month;
  const rounded = Object.fromEntries(Object.entries(parts).filter(([, v]) => v > 0).map(([k, v]) => [k, r2(v)])) as ManualHours["parts"];
  return { hours: r2(Math.min(total, cap)), capped: total > cap, parts: rounded, evidence };
}

export function roundTo(n: number, step: number) {
  return Math.round(n / step) * step;
}

/** hours_saved_month = min(manual, manual × (floor + (1 − floor) × job_fit)), to the nearest 0.5. */
export function hoursSaved(manual: number, jobFit: number, cfg: ValueConfig): number {
  const f = cfg.hours.saved_floor;
  const jf = Math.min(1, Math.max(0, jobFit));
  return roundTo(Math.min(manual, manual * (f + (1 - f) * jf)), cfg.hours.round_to);
}
