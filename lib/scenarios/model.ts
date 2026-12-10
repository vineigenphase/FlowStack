/**
 * ENGINE-V2 Phase 4: one invented business → its books, month by month, in Xero's API shapes (offline fixtures) and
 * as postings for Xero's import screens (live test). Pure apart from nothing: callers write the files.
 *
 * Timeline (all scenarios): UK, financial year ends 31 March, 13 months Oct 2025 (i = 0) … Oct 2026 (i = 12).
 * The refresh runs "now" = 4 Nov 2026 → books to 31 Oct 2026; this financial year = Apr–Oct 2026 (i = 6…12);
 * the prior year end 31 Mar 2026 is i = 5. Monthly reports have 12 columns: i = 12 (newest) … i = 1.
 *
 * How the numbers fit together (so the books balance and the derived cash flow reconciles by identity):
 *   - P&L per account per month = the spec's journal amount + bills posted to that account.
 *   - Balance sheet accounts (other than bank and retained earnings) follow the spec's month-end balances.
 *   - Profit for Apr–Sep 2025 (before i = 0, same financial year) is taken as 6 × month 0's profit.
 *   - Retained earnings at 31 Mar 2025 is solved so that the bank balance at 31 Oct 2025 is the spec's `bank0`;
 *     every later bank balance follows from the balance sheet.
 */
import { createHash } from "node:crypto";

export const MONTHS = 13;
export const FY_START_I = 6; // Apr 2026
export const PRIOR_FY_END_I = 5; // 31 Mar 2026
export const LAST_I = 12; // Oct 2026
export const NOW = "2026-11-04T10:00:00Z";

export type Cls = "REVENUE" | "EXPENSE" | "ASSET" | "LIABILITY" | "EQUITY";
export type Section = "Income" | "Less Cost of Sales" | "Less Operating Expenses" | "Bank" | "Current Assets" | "Fixed Assets" | "Current Liabilities" | "Non-current Liabilities" | "Equity";
export type Account = {
  code: string;
  name: string;
  type: string;
  cls: Cls;
  section: Section;
  rc?: string;
  sys?: string;
  /** P&L: the amount posted by journal (or sales invoice for income) in month i, before bills. */
  pl?: (i: number) => number;
  /** Balance sheet: the balance at the end of month i (sign as shown on the balance sheet). */
  bal?: (i: number) => number;
  /** Income posted by sales invoices in the import files (default: journals). */
  viaSalesInvoices?: boolean;
};
export type BillSpec = {
  contact: string;
  /** Net amount per bill, or per month i. */
  amount: number | ((i: number) => number);
  account: string;
  /** Months billed (default every month 0…12). */
  months?: number[];
  /** Day of the month the bill is dated (default 15). */
  day?: number;
  currency?: string;
  rate?: number;
};
export type ScenarioSpec = {
  id: string;
  orgName: string;
  bank0: number;
  accounts: Account[];
  bills: BillSpec[];
  /** Sales invoice customers for the import files (income split evenly between them). */
  customers?: string[];
};

export const uuid = (seed: string) => {
  const h = createHash("md5").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const f = (n: number) => n.toFixed(2);
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Calendar (year, month0) of month i. */
export const ym = (i: number) => ({ y: 2025 + Math.floor((9 + i) / 12), m: (9 + i) % 12 });
export const monthEnd = (i: number) => {
  const { y, m } = ym(i);
  return new Date(Date.UTC(y, m + 1, 0));
};
export const dayOf = (i: number, d: number) => {
  const { y, m } = ym(i);
  return new Date(Date.UTC(y, m, Math.min(d, monthEnd(i).getUTCDate())));
};
export const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
export const ALL_MONTHS = range(0, LAST_I);

export type Built = {
  files: Record<string, unknown>;
  /** Per account per month, for README tables and the import files. */
  plByMonth: Map<string, number[]>;
  balByMonth: Map<string, number[]>;
  bills: { contact: string; account: string; i: number; date: string; amount: number; currency: string; rate: number; number: string }[];
  totals: { revenueYtd: number; netProfitYtd: number; bankClose: number; bankOpen: number };
};

export function build(spec: ScenarioSpec): Built {
  const A = spec.accounts;
  const byCode = new Map(A.map((a) => [a.code, a]));
  const id = (a: Account) => uuid(`account:${spec.id}:${a.code}`);
  const plAccs = A.filter((a) => a.pl);
  const bank = A.find((a) => a.type === "BANK")!;
  const retained = A.find((a) => a.sys === "RETAINEDEARNINGS")!;
  for (const a of A) if (!a.pl && !a.bal && a !== bank && a !== retained) throw new Error(`${spec.id}: account ${a.code} has neither pl nor bal`);

  // ---- bills ----
  const bills: Built["bills"] = [];
  for (const b of spec.bills) {
    if (!byCode.get(b.account)?.pl) throw new Error(`${spec.id}: bill ${b.contact} posts to ${b.account}, not a P&L account`);
    for (const i of b.months ?? ALL_MONTHS) {
      const amount = r2(typeof b.amount === "number" ? b.amount : b.amount(i));
      if (!amount) continue;
      bills.push({ contact: b.contact, account: b.account, i, date: isoDay(dayOf(i, b.day ?? 15)), amount, currency: b.currency ?? "GBP", rate: b.rate ?? 1, number: `${slug(b.contact)}-${isoDay(dayOf(i, 1)).slice(0, 7)}` });
    }
  }

  // ---- P&L per month ----
  const plByMonth = new Map<string, number[]>();
  for (const a of plAccs) {
    plByMonth.set(
      a.code,
      ALL_MONTHS.map((i) => r2(a.pl!(i) + bills.filter((b) => b.account === a.code && b.i === i).reduce((t, b) => t + b.amount / b.rate, 0))),
    );
  }
  const profit = (i: number) => plAccs.reduce((t, a) => t + (a.cls === "REVENUE" ? 1 : -1) * plByMonth.get(a.code)![i]!, 0);
  const cye = (i: number) => r2(i < FY_START_I ? 6 * profit(0) + range(0, i).reduce((t, k) => t + profit(k), 0) : range(FY_START_I, i).reduce((t, k) => t + profit(k), 0));

  // ---- balance sheet per month ----
  const balByMonth = new Map<string, number[]>();
  const bsAccs = A.filter((a) => !a.pl);
  for (const a of bsAccs) if (a.bal) balByMonth.set(a.code, ALL_MONTHS.map((i) => r2(a.bal!(i))));
  const sumCls = (i: number, cls: Cls, skip: Account[] = []) => bsAccs.filter((a) => a.cls === cls && !skip.includes(a) && a.bal).reduce((t, a) => t + balByMonth.get(a.code)![i]!, 0);
  // Solve retained earnings at 31 Mar 2025 from bank0 at i = 0.
  const re0 = r2(spec.bank0 + sumCls(0, "ASSET", [bank]) - sumCls(0, "LIABILITY") - sumCls(0, "EQUITY", [retained]) - cye(0));
  const fy2526Profit = 6 * profit(0) + range(0, PRIOR_FY_END_I).reduce((t, k) => t + profit(k), 0);
  balByMonth.set(retained.code, ALL_MONTHS.map((i) => r2(i < FY_START_I ? re0 : re0 + fy2526Profit)));
  balByMonth.set(
    bank.code,
    ALL_MONTHS.map((i) => r2(sumCls(i, "LIABILITY") + sumCls(i, "EQUITY", [retained]) + balByMonth.get(retained.code)![i]! + cye(i) - sumCls(i, "ASSET", [bank]))),
  );

  // ---- Xero shapes ----
  const attr = (a: Account) => [{ Value: id(a), Id: "account" }];
  const cell = (v: string, a?: Account) => (a ? { Value: v, Attributes: attr(a) } : { Value: v });
  const organisation = {
    Organisations: [{ OrganisationID: uuid(`org:${spec.id}`), Name: spec.orgName, BaseCurrency: "GBP", CountryCode: "GB", FinancialYearEndDay: 31, FinancialYearEndMonth: 3 }],
  };
  const accounts = {
    Accounts: A.map((a) => ({
      AccountID: id(a),
      Code: a.code,
      Name: a.name,
      Type: a.type,
      Class: a.cls,
      Status: "ACTIVE",
      ...(a.rc ? { ReportingCode: a.rc } : {}),
      ...(a.sys ? { SystemAccount: a.sys } : {}),
    })),
  };
  const ytd = (code: string) => r2(range(FY_START_I, LAST_I).reduce((t, i) => t + plByMonth.get(code)![i]!, 0));

  /** P&L with one value column per entry of `cols` (each a list of months summed). */
  function plReport(cols: number[][], header: string[], title: string) {
    const val = (a: Account, c: number[]) => c.reduce((t, i) => t + plByMonth.get(a.code)![i]!, 0);
    const sec = (s: Section, total: string) => {
      const accs = plAccs.filter((a) => a.section === s);
      return {
        accs,
        row: {
          RowType: "Section",
          Title: s,
          Rows: [
            ...accs.map((a) => ({ RowType: "Row", Cells: [cell(a.name, a), ...cols.map((c) => cell(f(val(a, c)), a))] })),
            { RowType: "SummaryRow", Cells: [cell(total), ...cols.map((c) => cell(f(accs.reduce((t, a) => t + val(a, c), 0))))] },
          ],
        },
      };
    };
    const inc = sec("Income", "Total Income");
    const cos = sec("Less Cost of Sales", "Total Cost of Sales");
    const opx = sec("Less Operating Expenses", "Total Operating Expenses");
    const tot = (accs: Account[], c: number[]) => accs.reduce((t, a) => t + val(a, c), 0);
    const plain = (l: string, g: (c: number[]) => number) => ({ RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: [cell(l), ...cols.map((c) => cell(f(g(c))))] }] });
    return {
      Reports: [
        {
          ReportID: "ProfitAndLoss",
          ReportName: "Profit and Loss",
          ReportType: "ProfitAndLoss",
          ReportTitles: ["Profit & Loss", spec.orgName, title],
          ReportDate: "4 November 2026",
          Rows: [
            { RowType: "Header", Cells: [{ Value: "" }, ...header.map((h) => ({ Value: h }))] },
            inc.row,
            ...(cos.accs.length ? [cos.row] : []),
            plain("Gross Profit", (c) => tot(inc.accs, c) - tot(cos.accs, c)),
            opx.row,
            plain("Net Profit", (c) => tot(inc.accs, c) - tot(cos.accs, c) - tot(opx.accs, c)),
          ],
        },
      ],
    };
  }

  function bsReport(months: number[], header: string[], asAt: string) {
    const val = (a: Account, i: number) => balByMonth.get(a.code)![i]!;
    const sec = (s: Section, total: string, extra?: (i: number) => number) => {
      const accs = bsAccs.filter((a) => a.section === s);
      const sum = (i: number) => accs.reduce((t, a) => t + val(a, i), 0) + (extra ? extra(i) : 0);
      return {
        sum,
        row: {
          RowType: "Section",
          Title: s,
          Rows: [
            ...accs.map((a) => ({ RowType: "Row", Cells: [cell(a.name, a), ...months.map((i) => cell(f(val(a, i)), a))] })),
            ...(extra ? [{ RowType: "Row", Cells: [cell("Current Year Earnings"), ...months.map((i) => cell(f(extra(i))))] }] : []),
            { RowType: "SummaryRow", Cells: [cell(total), ...months.map((i) => cell(f(sum(i))))] },
          ],
        },
      };
    };
    const b = sec("Bank", "Total Bank");
    const ca = sec("Current Assets", "Total Current Assets");
    const fa = sec("Fixed Assets", "Total Fixed Assets");
    const cl = sec("Current Liabilities", "Total Current Liabilities");
    const ncl = sec("Non-current Liabilities", "Total Non-current Liabilities");
    const eq = sec("Equity", "Total Equity", cye);
    const has = (s: Section) => bsAccs.some((a) => a.section === s);
    const plain = (l: string, g: (i: number) => number) => ({ RowType: "Section", Title: "", Rows: [{ RowType: "Row", Cells: [cell(l), ...months.map((i) => cell(f(g(i))))] }] });
    const ta = (i: number) => b.sum(i) + ca.sum(i) + (has("Fixed Assets") ? fa.sum(i) : 0);
    const tl = (i: number) => cl.sum(i) + (has("Non-current Liabilities") ? ncl.sum(i) : 0);
    for (const i of months) if (Math.abs(ta(i) - tl(i) - eq.sum(i)) > 0.01) throw new Error(`${spec.id}: balance sheet month ${i} does not balance`);
    return {
      Reports: [
        {
          ReportID: "BalanceSheet",
          ReportName: "Balance Sheet",
          ReportType: "BalanceSheet",
          ReportTitles: ["Balance Sheet", spec.orgName, `As at ${asAt}`],
          ReportDate: "4 November 2026",
          Rows: [
            { RowType: "Header", Cells: [{ Value: "" }, ...header.map((h) => ({ Value: h }))] },
            { RowType: "Section", Title: "Assets", Rows: [] },
            b.row,
            ca.row,
            ...(has("Fixed Assets") ? [fa.row] : []),
            plain("Total Assets", ta),
            { RowType: "Section", Title: "Liabilities", Rows: [] },
            cl.row,
            ...(has("Non-current Liabilities") ? [ncl.row] : []),
            plain("Total Liabilities", tl),
            plain("Net Assets", (i) => ta(i) - tl(i)),
            eq.row,
          ],
        },
      ],
    };
  }

  function tbReport() {
    let td = 0;
    let tc = 0;
    const groups: [string, Cls][] = [["Revenue", "REVENUE"], ["Expenses", "EXPENSE"], ["Assets", "ASSET"], ["Liabilities", "LIABILITY"], ["Equity", "EQUITY"]];
    const sections = groups.map(([title, cls]) => ({
      RowType: "Section",
      Title: title,
      Rows: A.filter((a) => a.cls === cls).map((a) => {
        let d = 0;
        let c = 0;
        let md = 0;
        let mc = 0;
        if (a.pl) {
          const y = ytd(a.code);
          const m = plByMonth.get(a.code)![LAST_I]!;
          if (cls === "REVENUE") [c, mc] = [y, m];
          else [d, md] = [y, m];
        } else {
          const v = balByMonth.get(a.code)![LAST_I]!;
          const debitNatured = cls === "ASSET" ? v >= 0 : v < 0;
          if (debitNatured) d = Math.abs(v);
          else c = Math.abs(v);
        }
        td += d;
        tc += c;
        const lab = `${a.name} (${a.code})`;
        const s = (n: number) => (n ? f(n) : "");
        return { RowType: "Row", Cells: [cell(lab, a), cell(s(md), a), cell(s(mc), a), cell(s(d), a), cell(s(c), a)] };
      }),
    }));
    if (Math.abs(td - tc) > 0.01) throw new Error(`${spec.id}: trial balance does not balance (${td} vs ${tc})`);
    return {
      Reports: [
        {
          ReportID: "TrialBalance",
          ReportName: "Trial Balance",
          ReportType: "TrialBalance",
          ReportTitles: ["Trial Balance", spec.orgName, "As at 31 October 2026"],
          ReportDate: "4 November 2026",
          Rows: [
            { RowType: "Header", Cells: [{ Value: "Account" }, { Value: "Debit" }, { Value: "Credit" }, { Value: "YTD Debit" }, { Value: "YTD Credit" }] },
            ...sections,
            { RowType: "Section", Title: "", Rows: [{ RowType: "SummaryRow", Cells: [cell("Total"), cell(""), cell(""), cell(f(td)), cell(f(tc))] }] },
          ],
        },
      ],
    };
  }

  const monthlyCols = range(1, LAST_I).reverse(); // newest first: 12 … 1
  const bsHeader = (i: number) => {
    const d = monthEnd(i);
    return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  };
  const msDate = (d: string) => `/Date(${Date.parse(d + "T00:00:00Z")}+0000)/`;
  const lastBillI = Math.max(...bills.map((b) => b.i));
  const invoices = {
    Invoices: bills.map((b) => ({
      InvoiceID: uuid(`bill:${spec.id}:${b.contact}:${b.i}`),
      Type: "ACCPAY",
      InvoiceNumber: b.number,
      Contact: { ContactID: uuid(`contact:${spec.id}:${b.contact}`), Name: b.contact },
      Date: msDate(b.date),
      DateString: `${b.date}T00:00:00`,
      Status: b.i < lastBillI ? "PAID" : "AUTHORISED",
      Total: b.amount,
      CurrencyCode: b.currency,
      CurrencyRate: b.rate,
    })),
  };
  const end = monthEnd(LAST_I);
  const files = {
    "organisation.json": organisation,
    "accounts.json": accounts,
    "pl.json": plReport([range(FY_START_I, LAST_I)], ["31 Oct 26"], "1 April 2026 to 31 October 2026"),
    "pl-monthly.json": plReport(monthlyCols.map((i) => [i]), monthlyCols.map((i) => `${MON[ym(i).m]} ${String(ym(i).y).slice(2)}`), `1 ${MONTH_LONG[end.getUTCMonth()]} 2026 to 31 ${MONTH_LONG[end.getUTCMonth()]} 2026`),
    "bs-close.json": bsReport([LAST_I], [bsHeader(LAST_I)], "31 Oct 2026"),
    "bs-open.json": bsReport([PRIOR_FY_END_I], [bsHeader(PRIOR_FY_END_I)], "31 Mar 2026"),
    "bs-monthly.json": bsReport(monthlyCols, monthlyCols.map(bsHeader), "31 Oct 2026"),
    "tb.json": tbReport(),
    "invoices.json": invoices,
    // The bill-lines probe asks for a few suppliers' recent bills with lines; the fixture client serves them all and
    // detection keeps the suppliers it asked for.
    "invoices-lines.json": { Invoices: invoices.Invoices.map((x, k) => ({ ...x, LineItems: [{ AccountCode: bills[k]!.account }] })) },
    // App spend comes from bills only (ENGINE-V2 §4.2): imported bank lines only become transactions once reconciled.
    "banktransactions.json": { BankTransactions: [] },
  };
  const revenueYtd = plAccs.filter((a) => a.cls === "REVENUE").reduce((t, a) => t + ytd(a.code), 0);
  return {
    files,
    plByMonth,
    balByMonth,
    bills,
    totals: { revenueYtd: r2(revenueYtd), netProfitYtd: cye(LAST_I), bankClose: balByMonth.get(bank.code)![LAST_I]!, bankOpen: balByMonth.get(bank.code)![PRIOR_FY_END_I]! },
  };
}

export const slug = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, "").slice(0, 10);
export const monthLabel = (i: number) => `${MON[ym(i).m]} ${ym(i).y}`;
