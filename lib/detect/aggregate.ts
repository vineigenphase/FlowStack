/**
 * Supplier spend aggregation (BACKEND.md §6.2, D3). Bills and bank spend are grouped in memory by
 * contact + month + source. Only these aggregates leave this module; the rows are discarded.
 */
import type { Bill, SpendTxn } from "@/lib/xero/endpoints";
import { normaliseName } from "./normalise";

export type SpendAgg = {
  contactId: string;
  contactName: string;
  nameNorm: string;
  month: string; // YYYY-MM-01
  amount: number; // base currency
  source: "bill" | "bank";
  /** Round-2 3a: the latest transaction date in this month (YYYY-MM-DD). */
  lastDate: string;
};

export type SupplierHints = Map<string, { accountCodes: Set<string> }>;

export const monthOf = (d: Date) => `${d.toISOString().slice(0, 7)}-01`;
/** Not spend: voided bills, deleted bank transactions (Xero can return these to a change query). */
const NOT_SPEND = new Set(["VOIDED", "DELETED", "DRAFT", "SUBMITTED"]);
/** Xero's CurrencyRate is units of foreign currency per 1 unit of base currency. */
const toBase = (total: number, rate?: number) => (rate && rate > 0 ? total / rate : total);

export class SpendAggregator {
  private agg = new Map<string, SpendAgg>();
  /** Account codes seen on bank-spend lines per contact (bills come summaryOnly, without lines). */
  readonly hints: SupplierHints = new Map();

  addBills(rows: Bill[]) {
    for (const b of rows) if (!NOT_SPEND.has(b.Status.toUpperCase())) this.add(b.Contact.ContactID, b.Contact.Name, b.Date, toBase(b.Total, b.CurrencyRate), "bill");
  }

  addSpend(rows: SpendTxn[]) {
    for (const t of rows) {
      if (!t.Contact || NOT_SPEND.has((t.Status ?? "").toUpperCase())) continue;
      this.add(t.Contact.ContactID, t.Contact.Name, t.Date, toBase(t.Total, t.CurrencyRate), "bank");
      const h = this.hints.get(t.Contact.ContactID) ?? { accountCodes: new Set<string>() };
      for (const li of t.LineItems) if (li.AccountCode) h.accountCodes.add(li.AccountCode);
      this.hints.set(t.Contact.ContactID, h);
    }
  }

  private add(contactId: string, name: string, date: Date, amount: number, source: "bill" | "bank") {
    const month = monthOf(date);
    const day = date.toISOString().slice(0, 10);
    const key = `${contactId}|${month}|${source}`;
    const cur = this.agg.get(key);
    if (cur) {
      cur.amount += amount;
      if (day > cur.lastDate) cur.lastDate = day;
    } else this.agg.set(key, { contactId, contactName: name, nameNorm: normaliseName(name), month, amount, source, lastDate: day });
  }

  /** Account codes from bill lines (the bill-lines probe), added to the same hints as bank-spend lines. */
  addBillLines(rows: Bill[]) {
    for (const b of rows) {
      const h = this.hints.get(b.Contact.ContactID) ?? { accountCodes: new Set<string>() };
      for (const li of b.LineItems) if (li.AccountCode) h.accountCodes.add(li.AccountCode);
      this.hints.set(b.Contact.ContactID, h);
    }
  }

  result(): SpendAgg[] {
    return [...this.agg.values()].map((a) => ({ ...a, amount: Math.round(a.amount * 100) / 100 }));
  }
}
