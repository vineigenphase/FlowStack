/**
 * ENGINE-V2 Phase 4: the eight test businesses. Every one is INVENTED and labelled "(sample)". Amounts are net £.
 * Month i = 0 is Oct 2025, i = 12 is Oct 2026 (see model.ts).
 */
import type { Account, BillSpec, Cls, ScenarioSpec, Section } from "./model";

const lin = (a: number, b: number, from = 0, to = 12) => (i: number) => (i <= from ? a : i >= to ? b : a + ((b - a) * (i - from)) / (to - from));
const grow = (base: number, rate: number) => (i: number) => base * (1 + rate) ** i;
const flat = (v: number) => () => v;
const zero = flat(0);
const sum3 = (g: (i: number) => number, i: number) => g(i) + g(i - 1) + g(i - 2);

const pl = (code: string, name: string, type: string, section: Section, rc: string, fn: (i: number) => number, extra: Partial<Account> = {}): Account => ({
  code, name, type, cls: (section === "Income" ? "REVENUE" : "EXPENSE") as Cls, section, rc, pl: fn, ...extra,
});
const inc = (code: string, name: string, fn: (i: number) => number, rc = "REV.TUR.SAL") => pl(code, name, "REVENUE", "Income", rc, fn, { viaSalesInvoices: true });
const cos = (code: string, name: string, fn: (i: number) => number, rc = "EXP.COS") => pl(code, name, "DIRECTCOSTS", "Less Cost of Sales", rc, fn);
const opx = (code: string, name: string, rc: string, fn: (i: number) => number) => pl(code, name, "OVERHEADS", "Less Operating Expenses", rc, fn);
const bs = (code: string, name: string, type: string, cls: Cls, section: Section, rc: string | undefined, bal: ((i: number) => number) | undefined, sys?: string): Account => ({
  code, name, type, cls, section, ...(rc ? { rc } : {}), ...(sys ? { sys } : {}), ...(bal ? { bal } : {}),
});

/** Bank, debtors, creditors, VAT, PAYE, corporation tax, share capital, retained earnings. */
function core(o: { ar: (i: number) => number; ap: (i: number) => number; vat?: (i: number) => number; paye?: (i: number) => number; ct?: (i: number) => number; extra?: Account[] }): Account[] {
  return [
    bs("090", "Business Bank Account", "BANK", "ASSET", "Bank", undefined, undefined),
    bs("610", "Accounts Receivable", "CURRENT", "ASSET", "Current Assets", "ASS.CUR.REC.TRA", o.ar, "DEBTORS"),
    ...(o.extra ?? []),
    bs("800", "Accounts Payable", "CURRLIAB", "LIABILITY", "Current Liabilities", "LIA.CUR.TRA", o.ap, "CREDITORS"),
    bs("820", "VAT", "CURRLIAB", "LIABILITY", "Current Liabilities", "LIA.CUR.TAX.VAT", o.vat ?? flat(30_000), "GST"),
    bs("825", "PAYE & NI Payable", "CURRLIAB", "LIABILITY", "Current Liabilities", "LIA.CUR.TAX.OTH", o.paye ?? flat(15_000)),
    bs("830", "Corporation Tax Payable", "CURRLIAB", "LIABILITY", "Current Liabilities", "LIA.CUR.TAX.COR", o.ct ?? flat(20_000)),
    bs("950", "Share Capital", "EQUITY", "EQUITY", "Equity", "EQU.SHA", flat(100)),
    bs("960", "Retained Earnings", "EQUITY", "EQUITY", "Equity", "EQU.RET", undefined, "RETAINEDEARNINGS"),
  ];
}
const payroll = (wages: number, ni: number, pens: number, names = ["Wages and Salaries", "Employers National Insurance", "Employers Pensions"]) => [
  opx("477", names[0]!, "EXP.STF.WAG", flat(wages)),
  opx("478", names[1]!, "EXP.STF.ENI", flat(ni)),
  opx("479", names[2]!, "EXP.STF.PEN", flat(pens)),
];
const XERO: BillSpec = { contact: "Xero (UK) Ltd", amount: 59, account: "485" };
const ALL = Array.from({ length: 13 }, (_, i) => i);

// ---------------------------------------------------------------------------------------------------------------
// S1 ecom-no-stock: Shopify + Amazon seller, stock building up, no inventory app (and no A2X/Link My Books).
const s1Shopify = grow(85_000, 0.02);
const s1Amazon = grow(48_000, 0.02);
const s1Sales = (i: number) => s1Shopify(i) + s1Amazon(i);
const s1Cogs = (i: number) => 0.48 * s1Sales(i);
/** Stock days: about 70 until April, then rising to about 150 by October. */
const s1StockDays = lin(70, 150, 6, 12);
const S1: ScenarioSpec = {
  id: "ecom-no-stock",
  orgName: "Brightside Homeware Ltd (sample)",
  bank0: 260_000,
  customers: ["Shopify Payouts", "Amazon EU Sarl"],
  accounts: [
    inc("200", "Sales - Shopify", s1Shopify),
    inc("201", "Sales - Amazon", s1Amazon),
    cos("310", "Cost of Goods Sold", (i) => s1Cogs(i) - 40_000, "EXP.COS.PUR"),
    cos("320", "Postage and Fulfilment", (i) => 0.05 * s1Sales(i)),
    cos("325", "Marketplace Fees", (i) => 0.15 * s1Amazon(i)),
    opx("400", "Advertising & Marketing", "EXP", flat(9_000)),
    opx("404", "Bank Fees", "EXP.ADM.FIN.BNK", flat(150)),
    opx("469", "Warehouse Rent", "EXP.EST.REN", flat(4_500)),
    ...payroll(22_000, 2_300, 650),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({
      ar: lin(6_000, 9_000),
      ap: lin(55_000, 90_000),
      extra: [bs("630", "Inventory", "INVENTORY", "ASSET", "Current Assets", "ASS.CUR.INY", (i) => (sum3(s1Cogs, i) * 4 * s1StockDays(i)) / 365)],
    }),
  ],
  bills: [
    { contact: "Yiwu Trading Co Ltd", amount: 40_000, account: "310" },
    { contact: "Shopify International Limited", amount: 299, account: "485" },
    { contact: "Amazon Seller Services", amount: 25, account: "325" },
    { contact: "BrightPay Connect", amount: 20, account: "485" },
    XERO,
  ],
};

// S2 saas-debtors: Stripe subscriptions (fees netted from payouts, posted by journal), debtor days 38 → 55.
const s2Rev = grow(150_000, 0.01);
const s2Dd = lin(38, 55, 8, 12);
const S2: ScenarioSpec = {
  id: "saas-debtors",
  orgName: "Lumenfold Software Ltd (sample)",
  bank0: 420_000,
  customers: ["Harrow Logistics Ltd", "Penfield Health Ltd", "Orrin Retail Group"],
  accounts: [
    inc("200", "Subscription Revenue", s2Rev),
    cos("310", "Hosting & Infrastructure", zero),
    cos("320", "Payment Processing Fees", (i) => 0.025 * s2Rev(i)),
    opx("400", "Advertising & Marketing", "EXP", flat(8_000)),
    opx("469", "Rent", "EXP.EST.REN", zero),
    ...payroll(70_000, 8_000, 2_500, ["Salaries", "Employers National Insurance", "Pensions Costs"]),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({
      ar: (i) => (s2Dd(i) / 365) * 4 * sum3(s2Rev, i),
      ap: flat(40_000),
      extra: [],
    }),
    bs("835", "Deferred Revenue", "CURRLIAB", "LIABILITY", "Current Liabilities", "LIA.CUR.ACC", lin(300_000, 330_000)),
  ],
  bills: [
    { contact: "Amazon Web Services EMEA SARL", amount: 14_000, account: "310" },
    { contact: "Regus Management Ltd", amount: 4_200, account: "469" },
    { contact: "Staffology Ltd", amount: 60, account: "485" },
    XERO,
  ],
};

// S3 payroll-journals: payroll posted by monthly manual journals; Deputy (rota) paid monthly; no payroll app.
const S3: ScenarioSpec = {
  id: "payroll-journals",
  orgName: "Harbour & Hearth Ltd (sample)",
  bank0: 150_000,
  customers: ["Card takings (Lightspeed)"],
  accounts: [
    inc("200", "Food Sales", flat(160_000)),
    inc("201", "Drink Sales", flat(60_000)),
    cos("310", "Cost of Goods Sold", flat(66_000 - 30_000), "EXP.COS.PUR"),
    opx("445", "Light, Power, Heating", "EXP.EST.UTI", zero),
    opx("469", "Rent", "EXP.EST.REN", flat(12_000)),
    ...payroll(75_000, 7_800, 2_200),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({
      ar: flat(4_000),
      ap: flat(60_000),
      paye: lin(30_000, 32_000),
      extra: [bs("630", "Inventory", "INVENTORY", "ASSET", "Current Assets", "ASS.CUR.INY", flat(25_000))],
    }),
  ],
  bills: [
    { contact: "Brakes Bros Ltd", amount: 30_000, account: "310" },
    { contact: "British Gas Business", amount: 4_500, account: "445" },
    { contact: "Deputy", amount: 220, account: "485" },
    { contact: "Lightspeed (UK) Ltd", amount: 189, account: "485" },
    XERO,
  ],
};

// S4 well-covered: Dext, Pleo and BrightPay all paid monthly. Their lines must not be flagged.
const S4: ScenarioSpec = {
  id: "well-covered",
  orgName: "Quillstone Consulting Ltd (sample)",
  bank0: 300_000,
  customers: ["Marlow Insurance plc", "Kestrel Energy Ltd"],
  accounts: [
    inc("200", "Consulting Fees", flat(120_000)),
    opx("400", "Advertising & Marketing", "EXP", flat(2_500)),
    opx("429", "General Expenses", "EXP", flat(800)),
    opx("469", "Rent", "EXP.EST.REN", flat(6_000)),
    ...payroll(55_000, 6_000, 1_700),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    opx("489", "Telephone & Internet", "EXP.ADM.TEL", flat(300)),
    opx("493", "Travel - National", "EXP.ADM.TRA", flat(3_500)),
    ...core({ ar: flat(150_000), ap: flat(25_000), paye: flat(18_000), vat: flat(35_000) }),
  ],
  bills: [
    { contact: "Dext Software Ltd", amount: 30, account: "485" },
    { contact: "Pleo Technologies Ltd", amount: 105, account: "485" },
    { contact: "BrightPay Connect", amount: 25, account: "485" },
    XERO,
  ],
};

// S5 one-off-legal: one £40k legal bill in July 2026; otherwise about £300 a month.
const LEGAL_MONTH = 9; // Jul 2026
const S5: ScenarioSpec = {
  id: "one-off-legal",
  orgName: "Fernmoor Design Studio Ltd (sample)",
  bank0: 220_000,
  customers: ["Alder & Finch Architects", "Wexley Homes Ltd"],
  accounts: [
    inc("200", "Design Fees", flat(90_000)),
    opx("441", "Legal Expenses", "EXP.ADM.FEE", (i) => (i === LEGAL_MONTH ? 0 : 300)),
    opx("469", "Rent", "EXP.EST.REN", flat(5_000)),
    ...payroll(40_000, 4_300, 1_200),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({ ar: flat(110_000), ap: flat(20_000) }),
  ],
  bills: [
    { contact: "Kendrick Shaw LLP", amount: 40_000, account: "441", months: [LEGAL_MONTH] },
    { contact: "BrightPay Connect", amount: 20, account: "485" },
    XERO,
  ],
};

// S6 lapsing-pleo: Pleo paid monthly Oct 2025–Sep 2026, nothing in Oct 2026; other bills keep coming to 28 Oct.
const S6: ScenarioSpec = {
  id: "lapsing-pleo",
  orgName: "Tidewater Events Ltd (sample)",
  bank0: 180_000,
  customers: ["Corvane Conferences Ltd", "Hallam University"],
  accounts: [
    inc("200", "Event Revenue", flat(140_000)),
    cos("310", "Venue and Catering Costs", flat(50_000)),
    opx("400", "Advertising & Marketing", "EXP", flat(4_000)),
    opx("420", "Entertainment", "EXP.ADM.ENT", flat(2_500)),
    opx("469", "Rent", "EXP.EST.REN", zero),
    ...payroll(38_000, 4_000, 1_100),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    opx("493", "Travel - National", "EXP.ADM.TRA", flat(4_000)),
    ...core({ ar: flat(90_000), ap: flat(45_000) }),
  ],
  bills: [
    { contact: "Pleo Technologies Ltd", amount: 105, account: "485", months: ALL.slice(0, 12) },
    { contact: "Canalside Properties Ltd", amount: 5_500, account: "469", day: 28 },
    { contact: "BrightPay Connect", amount: 20, account: "485" },
    XERO,
  ],
};

// S7 miscoded-software: software bills (Slack, Microsoft 365, Google Workspace) posted to General Expenses.
const S7: ScenarioSpec = {
  id: "miscoded-software",
  orgName: "Ashgrove Analytics Ltd (sample)",
  bank0: 260_000,
  customers: ["Norgate Pharma Ltd", "Ellery Foods plc"],
  accounts: [
    inc("200", "Analytics Services", flat(100_000)),
    opx("429", "General Expenses", "EXP", flat(200)),
    opx("469", "Rent", "EXP.EST.REN", flat(4_000)),
    ...payroll(48_000, 5_200, 1_400),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({ ar: flat(120_000), ap: flat(18_000) }),
  ],
  bills: [
    { contact: "Slack Technologies", amount: 420, account: "429" },
    { contact: "Microsoft 365 (MSFT)", amount: 310, account: "429" },
    { contact: "Google Workspace", amount: 260, account: "429" },
    { contact: "Dext Software Ltd", amount: 30, account: "485" },
    { contact: "GoCardless Ltd", amount: 95, account: "485" },
    { contact: "BrightPay Connect", amount: 20, account: "485" },
    XERO,
  ],
};

// S8 unknown-supplier: monthly bills from a software vendor that isn't in the catalogue.
const S8: ScenarioSpec = {
  id: "unknown-supplier",
  orgName: "Pennant Robotics Ltd (sample)",
  bank0: 240_000,
  customers: ["Calder Engineering Ltd", "Tamworth Automation"],
  accounts: [
    inc("200", "Sales", flat(95_000)),
    opx("469", "Rent", "EXP.EST.REN", flat(4_500)),
    ...payroll(42_000, 4_500, 1_300),
    opx("485", "Software Subscriptions", "EXP.ADM.SUB", zero),
    ...core({ ar: flat(100_000), ap: flat(20_000) }),
  ],
  bills: [
    { contact: "Tillflow Ltd", amount: 79, account: "485" },
    { contact: "BrightPay Connect", amount: 20, account: "485" },
    XERO,
  ],
};

export const SCENARIOS: ScenarioSpec[] = [S1, S2, S3, S4, S5, S6, S7, S8];
