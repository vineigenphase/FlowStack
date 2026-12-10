/**
 * ENGINE-V2 Phase 4: CSV files for Xero's own import screens. Column headers are NEVER typed here: each file copies
 * the header row of the template the owner downloaded from Xero into fixtures/xero-import-templates/, and fills the
 * columns it knows by name. A required (*) column it can't fill stops that file, so a template change is caught.
 *
 * Postings (same months and amounts as the offline fixtures):
 *   chart of accounts  every account that isn't a bank or Xero system account (debtors, creditors, VAT, retained earnings)
 *   contacts           every supplier and customer
 *   bills              every app and supplier bill (authorised; approve them if they import as drafts)
 *   sales invoices     income accounts marked viaSalesInvoices, split evenly across the customers, dated the 28th
 *   manual journals    opening balances (30 Sep 2025), then per month: P&L amounts not posted by a bill or invoice,
 *                      and movements on the other balance sheet accounts (stock, PAYE, tax, deferred revenue)
 * Xero doesn't allow bank or system accounts in manual journals and imports no payments, so journals balance against a
 * clearing account (9990) and imported invoices stay unpaid: the live balance sheet differs from offline (see the
 * scenario README). Tax is "No VAT" everywhere so imported amounts equal the offline ones.
 */
import fs from "node:fs";
import path from "node:path";
import type { Built, ScenarioSpec } from "./model";
import { ALL_MONTHS, dayOf, isoDay, monthEnd } from "./model";

export const TEMPLATE_DIR = path.resolve(process.cwd(), "fixtures/xero-import-templates");
export const TEMPLATES = {
  chart: "chart-of-accounts.csv",
  contacts: "contacts.csv",
  bills: "bills.csv",
  sales: "sales-invoices.csv",
  journals: "manual-journals.csv",
} as const;
const CLEARING = { code: "9990", name: "Scenario Clearing (sample)", type: "Current Liability" };
const NO_VAT = "No VAT";
const TYPE_NAME: Record<string, string> = {
  REVENUE: "Revenue", SALES: "Sales", OTHERINCOME: "Other Income", DIRECTCOSTS: "Direct Costs", OVERHEADS: "Overhead", EXPENSE: "Expense",
  DEPRECIATN: "Depreciation", CURRENT: "Current Asset", INVENTORY: "Inventory", PREPAYMENT: "Prepayment", FIXED: "Fixed Asset",
  CURRLIAB: "Current Liability", TERMLIAB: "Non-current Liability", LIABILITY: "Liability", EQUITY: "Equity",
};

type Row = Record<string, string | number>;
/** Header → field key: lower case, no "*", no spaces or punctuation ("*Tax Code" → "taxcode"). */
const norm = (h: string) => h.replace(/^﻿/, "").replace(/\*/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
const csvCell = (v: string | number | undefined) => {
  const s = v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const addDays = (d: string, n: number) => isoDay(new Date(Date.parse(d + "T00:00:00Z") + n * 86_400_000));
const r2 = (n: number) => Math.round(n * 100) / 100;

export function readHeader(file: string): string[] | null {
  if (!fs.existsSync(file)) return null;
  const first = fs.readFileSync(file, "utf8").split(/\r?\n/)[0] ?? "";
  return first.split(",").map((h) => h.trim().replace(/^"|"$/g, ""));
}

/** Rows (by normalised field key) → CSV text in the template's own column order. Throws on an unfillable * column. */
export function toCsv(header: string[], rows: Row[], file: string): string {
  const keys = header.map(norm);
  const known = new Set(rows.flatMap((r) => Object.keys(r)));
  const missing = header.filter((h, i) => h.includes("*") && !known.has(keys[i]!));
  if (missing.length) throw new Error(`${file}: required template columns this generator can't fill: ${missing.join(", ")}`);
  return [header.map(csvCell).join(","), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(","))].join("\r\n") + "\r\n";
}

export function importRows(spec: ScenarioSpec, b: Built) {
  const system = new Set(["DEBTORS", "CREDITORS", "GST", "RETAINEDEARNINGS"]);
  const chart: Row[] = [
    ...spec.accounts
      .filter((a) => a.type !== "BANK" && !(a.sys && system.has(a.sys)))
      .map((a) => ({ code: a.code, name: a.name, type: TYPE_NAME[a.type] ?? a.type, taxcode: NO_VAT, description: "SAMPLE scenario account" })),
    { code: CLEARING.code, name: CLEARING.name, type: CLEARING.type, taxcode: NO_VAT, description: "Balances the scenario's manual journals (SAMPLE)" },
  ];
  const customers = spec.customers ?? ["Sample Customer Ltd"];
  const contactNames = [...new Set([...spec.bills.map((x) => x.contact), ...customers])];
  const contacts: Row[] = contactNames.map((n) => ({ contactname: n }));
  const bills: Row[] = b.bills.map((x) => ({
    contactname: x.contact, invoicenumber: x.number, reference: "SAMPLE", invoicedate: dmy(x.date), duedate: dmy(addDays(x.date, 30)),
    description: `${x.contact} (sample)`, quantity: 1, unitamount: x.amount.toFixed(2), accountcode: x.account, taxtype: NO_VAT, currency: x.currency,
  }));
  const sales: Row[] = [];
  for (const a of spec.accounts.filter((x) => x.viaSalesInvoices)) {
    for (const i of ALL_MONTHS) {
      const total = b.plByMonth.get(a.code)![i]!;
      customers.forEach((c, k) => {
        const share = k < customers.length - 1 ? r2(total / customers.length) : r2(total - r2(total / customers.length) * (customers.length - 1));
        const date = isoDay(dayOf(i, 28));
        sales.push({
          contactname: c, invoicenumber: `S-${a.code}-${date.slice(0, 7)}-${k + 1}`, reference: "SAMPLE", invoicedate: dmy(date), duedate: dmy(addDays(date, 30)),
          description: `${a.name} ${date.slice(0, 7)} (sample)`, quantity: 1, unitamount: share.toFixed(2), accountcode: a.code, taxtype: NO_VAT, currency: "GBP",
        });
      });
    }
  }
  // Manual journals: positive = debit, negative = credit (Xero's journal import convention).
  const journals: Row[] = [];
  const journal = (date: string, narration: string, lines: [string, number, string][]) => {
    const used = lines.filter(([, v]) => Math.abs(v) >= 0.005);
    if (!used.length) return;
    const net = r2(used.reduce((t, [, v]) => t + v, 0));
    for (const [code, v, desc] of [...used, [CLEARING.code, -net, "Clearing (sample)"] as [string, number, string]]) {
      if (Math.abs(v) < 0.005) continue;
      journals.push({ narration, date: dmy(date), description: desc, accountcode: code, taxrate: NO_VAT, amount: r2(v).toFixed(2) });
    }
  };
  const bsJournal = spec.accounts.filter((a) => a.bal && !(a.sys && system.has(a.sys)) && a.type !== "BANK");
  const debitSign = (cls: string) => (cls === "ASSET" ? 1 : -1);
  journal("2025-09-30", "Opening balances (sample)", bsJournal.map((a) => [a.code, debitSign(a.cls) * b.balByMonth.get(a.code)![0]!, `${a.name} opening`]));
  for (const i of ALL_MONTHS) {
    const end = isoDay(monthEnd(i));
    const lines: [string, number, string][] = [];
    for (const a of spec.accounts.filter((x) => x.pl && !x.viaSalesInvoices)) {
      const billed = b.bills.filter((x) => x.account === a.code && x.i === i).reduce((t, x) => t + x.amount / x.rate, 0);
      const v = r2(b.plByMonth.get(a.code)![i]! - billed);
      lines.push([a.code, a.cls === "REVENUE" ? -v : v, a.name]);
    }
    if (i > 0) for (const a of bsJournal) lines.push([a.code, debitSign(a.cls) * r2(b.balByMonth.get(a.code)![i]! - b.balByMonth.get(a.code)![i - 1]!), `${a.name} movement`]);
    journal(end, `Month-end journal ${end.slice(0, 7)} (sample)`, lines);
  }
  return { chart, contacts, bills, sales, journals };
}

/** Writes each CSV whose template is present. Returns the files written and the templates still missing. */
export function writeImports(spec: ScenarioSpec, b: Built, outDir: string, templateDir = TEMPLATE_DIR) {
  const rows = importRows(spec, b);
  const plan: [keyof typeof TEMPLATES, Row[], string][] = [
    ["chart", rows.chart, "1-chart-of-accounts.csv"],
    ["contacts", rows.contacts, "2-contacts.csv"],
    ["journals", rows.journals.filter((r) => String(r.narration).startsWith("Opening")), "3-opening-balances-journal.csv"],
    ["bills", rows.bills, "4-bills.csv"],
    ["sales", rows.sales, "5-sales-invoices.csv"],
    ["journals", rows.journals.filter((r) => !String(r.narration).startsWith("Opening")), "6-monthly-journals.csv"],
  ];
  const written: string[] = [];
  const missing: string[] = [];
  for (const [t, rs, name] of plan) {
    const header = readHeader(path.join(templateDir, TEMPLATES[t]));
    if (!header) {
      if (!missing.includes(TEMPLATES[t])) missing.push(TEMPLATES[t]);
      continue;
    }
    if (!rs.length) continue;
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, name), toCsv(header, rs, TEMPLATES[t]));
    written.push(name);
  }
  return { written, missing };
}
