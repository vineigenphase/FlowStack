/**
 * SAMPLE DATA. Builds the value engine's activity fixtures for fixtures/xero/demo-uk-ecommerce (Northwind Goods Ltd,
 * the /demo and landing-page sample): a year of bills, sales invoices, unreconciled bank lines and manual journals,
 * in Xero's JSON shapes, on Northwind's own account codes. Deterministic (fixed seed), so re-running changes nothing.
 *
 *   pnpm tsx scripts/make-ecommerce-activity.ts
 *
 * Volumes are what a UK ecommerce business of this size typically keys by hand: weekly stock bills, courier and
 * marketplace invoices, card spend left unreconciled, and month-end journals for payroll, stock and depreciation.
 * Nothing here is real data. The report period ends 31 Oct 2026, so the year counted is Nov 2025 to Oct 2026.
 */
import fs from "node:fs";
import path from "node:path";

const DIR = path.resolve("fixtures/xero/demo-uk-ecommerce");
const START = Date.UTC(2025, 10, 1); // 1 Nov 2025
const DAY = 86_400_000;
const YEAR_DAYS = 365;

let seed = 20261031;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32);
const money = (lo: number, hi: number) => Math.round((lo + rnd() * (hi - lo)) * 100) / 100;
const xdate = (ms: number) => `/Date(${ms}+0000)/`;
const id = (kind: number, n: number) => `00000000-0000-${String(kind).padStart(4, "0")}-0000-${String(n).padStart(12, "0")}`;

/** Spread `count` dates across the year (deterministic jitter). */
const spread = (count: number) => Array.from({ length: count }, (_, i) => START + Math.floor(((i + rnd() * 0.8) * YEAR_DAYS * DAY) / count));
const monthEnds = () => Array.from({ length: 12 }, (_, m) => Date.UTC(2025, 11 + m, 0)); // last day of Nov 2025 … Oct 2026

// Bills (ACCPAY) by account code, a year: [code, count, low £, high £]
const BILLS: [string, number, number, number][] = [
  ["310", 156, 1800, 9500], // stock from 3 suppliers, weekly-ish
  ["320", 52, 600, 2400], // courier invoices, weekly
  ["325", 24, 300, 1800], // payment and marketplace fee invoices
  ["400", 40, 250, 4200], // ad agencies, influencers, print
  ["412", 12, 650, 650], // accountancy retainer
  ["433", 2, 2100, 2600], // insurance
  ["469", 12, 3500, 3500], // warehouse rent
  ["485", 30, 20, 450], // software billed by invoice
  ["489", 12, 120, 180], // phone and internet
];

// Sales invoices (ACCREC): wholesale and B2B orders on Other Revenue; marketplace sales arrive via A2X, not invoices.
const SALES = { code: "260", count: 72, lo: 400, hi: 6500, contacts: 18, overdue: 9 };

// Unreconciled bank lines: card spend and fees nobody has matched yet.
const BANK: [string, number, number, number][] = [
  ["485", 70, 8, 180],
  ["400", 55, 15, 600],
  ["404", 36, 2, 40],
  ["320", 25, 6, 90],
];

const bills = [] as object[];
let n = 0;
for (const [code, count, lo, hi] of BILLS)
  for (const d of spread(count)) bills.push({ InvoiceID: id(12, ++n), Type: "ACCPAY", Status: "PAID", Date: xdate(d), LineItems: [{ AccountCode: code, LineAmount: money(lo, hi) }] });

const sales = [] as object[];
n = 0;
const asAt = Date.UTC(2026, 9, 31);
for (const d of spread(SALES.count)) {
  const due = d + 30 * DAY;
  const i = ++n;
  const unpaid = i > SALES.count - SALES.overdue - 3; // the last few are still open; most of those are overdue
  sales.push({
    InvoiceID: id(13, i),
    Type: "ACCREC",
    Status: unpaid ? "AUTHORISED" : "PAID",
    Date: xdate(d),
    DueDate: xdate(due),
    AmountDue: unpaid ? money(SALES.lo, SALES.hi) : 0,
    Contact: { ContactID: id(14, 1 + Math.floor(rnd() * SALES.contacts)) },
    LineItems: [{ AccountCode: SALES.code, LineAmount: money(SALES.lo, SALES.hi) }],
  });
}
void asAt;

const bank = [] as object[];
n = 0;
for (const [code, count, lo, hi] of BANK)
  for (const d of spread(count)) bank.push({ BankTransactionID: id(15, ++n), Status: "AUTHORISED", IsReconciled: false, Date: xdate(d), LineItems: [{ AccountCode: code, LineAmount: money(lo, hi) }] });

const journals = [] as object[];
n = 0;
const MJ = (d: number, narration: string, lines: [string, number][]) =>
  journals.push({ ManualJournalID: id(11, ++n), Date: xdate(d), Status: "POSTED", Narration: narration, UpdatedDateUTC: xdate(d + DAY), JournalLines: lines.map(([AccountCode, LineAmount]) => ({ AccountCode, LineAmount })) });
const MONTH = ["November", "December", "January", "February", "March", "April", "May", "June", "July", "August", "September", "October"];
monthEnds().forEach((d, m) => {
  const wages = money(23000, 25500);
  const ni = Math.round(wages * 0.11 * 100) / 100;
  const pension = Math.round(wages * 0.05 * 100) / 100;
  MJ(d, `Payroll journal ${MONTH[m]}`, [["477", wages], ["478", ni], ["479", pension], ["825", -(wages + ni + pension)]]);
  const stock = money(-9000, 14000);
  MJ(d, `Stock adjustment ${MONTH[m]} stock count`, [["630", stock], ["310", -stock]]);
  MJ(d, `Depreciation ${MONTH[m]}`, [["416", 450], ["711", -450]]);
  const fees = money(2800, 4600);
  MJ(d, `Amazon settlement fees ${MONTH[m]}`, [["325", fees], ["201", -fees]]);
  if (m % 3 === 2) MJ(d, `Accruals and prepayments Q${(m + 1) / 3}`, [["400", money(1500, 4000)], ["800", -money(1500, 4000)]]);
});

const write = (file: string, body: object) => fs.writeFileSync(path.join(DIR, file), JSON.stringify({ _sample: "SAMPLE DATA", ...body }, null, 1) + "\n");
write("activity-bills.json", { Invoices: bills });
write("activity-sales.json", { Invoices: sales });
write("activity-bank.json", { BankTransactions: bank });
write("manualjournals.json", { ManualJournals: journals });
console.log(`activity fixtures (SAMPLE): ${bills.length} bills, ${sales.length} sales invoices, ${bank.length} bank lines, ${journals.length} manual journals`);
