/**
 * FlowStack data model — BACKEND.md §12.
 * Every tenant table carries org_id and has RLS enabled (see db/migrations/*_rls.sql).
 * Catalogue tables are global and read-only to the app role.
 */
import {
  bigint,
  bigserial,
  boolean,
  customType,
  date,
  index,
  doublePrecision,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => "bytea",
});

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
const money = (name: string) => numeric(name, { precision: 14, scale: 2, mode: "number" });

// ---------- identity & tenancy ----------

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  /** The identity key (SECURITY-BUILD §1.2): Xero's user id. Nullable until each existing user signs in again. */
  xeroUserId: text("xero_user_id").unique("users_xero_user_id_unique"),
  /** Set only by an admin (setAdmin, audit-logged), never by sign-in. Admin = this AND ADMIN_EMAILS. */
  isAdmin: boolean("is_admin").notNull().default(false),
  /** v1.1 A: asked once (finance director, financial controller, ...). Changes no permissions. */
  jobTitle: text("job_title"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * Server-side session records (SECURITY-BUILD §1.3). The fs_session cookie carries only the id (sealed); every request
 * checks the record isn't revoked or past its idle/absolute limit. Owner connection only: no grant to the app role.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastSeenAt: ts("last_seen_at").notNull().defaultNow(),
    /** Last admin action; admin rights lapse after ADMIN_IDLE_MIN without one (re-auth). */
    adminSeenAt: ts("admin_seen_at"),
    ipHash: text("ip_hash"),
    /** Browser family only (lib/audit uaFamily). */
    ua: text("ua"),
    revokedAt: ts("revoked_at"),
    revokeReason: text("revoke_reason"),
  },
  (t) => [index("sessions_user").on(t.userId, t.revokedAt)],
);

/**
 * Token buckets for rate limits (SECURITY-BUILD §2.4). key = "<bucket>:<HMAC of IP | user id | org id>", never a raw
 * IP. Rows idle for a day are purged nightly. Owner connection only.
 */
export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  tokens: doublePrecision("tokens").notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const orgs = pgTable("orgs", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  baseCurrency: text("base_currency").notNull().default("GBP"),
  country: text("country"),
  fyEndMonth: integer("fy_end_month").notNull().default(3),
  fyEndDay: integer("fy_end_day").notNull().default(31),
  industry: text("industry"),
  markets: text("markets").array().notNull().default(["UK"]),
  includeCurrentMonth: boolean("include_current_month").notNull().default(false),
  /** Round-2 3d: the monthly digest a week before billing. Off until the business turns it on. */
  digestOptIn: boolean("digest_opt_in").notNull().default(false),
  /** NEXT-STEPS P0.5: a tester (finance leaders' council): free, full access, no Stripe. Set when an invited person connects. */
  designPartner: boolean("design_partner").notNull().default(false),
  /** Round-2 3a: the latest date of any bill or spend bank transaction seen: how far the books are entered. */
  booksThrough: date("books_through"),
  /** Consent (opt-in) to count what this business pays each app in anonymous peer ranges (10+ businesses). */
  sharePrices: boolean("share_prices").notNull().default(false),
  /**
   * Consent (opt-in) for Ask to send a summary of this business (industry, size band, app names, which finance
   * jobs need a look; never amounts or transactions) to our AI provider. Xero terms 7(b)(ii): no API data to a
   * third party without the user's consent.
   */
  askAi: boolean("ask_ai").notNull().default(false),
  sample: boolean("sample").notNull().default(false),
  /**
   * Value engine §4: trial sees KPI (trend) lines only; business and group see everything. Enforced on the server
   * (lib/plan). A design partner or an active subscription counts as business whatever this says.
   */
  plan: text("plan", { enum: ["trial", "business", "group"] }).notNull().default("trial"),
  /** 14 days from the first connection (set by the Xero callback); null = no end set yet. */
  trialEndsAt: ts("trial_ends_at"),
  /** Value engine §2: "we're planning to hire in finance" (Settings). Turns on the avoided-hire headline at ≥ 0.8 FTE. */
  planningHire: boolean("planning_hire").notNull().default(false),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const orgMembers = pgTable(
  "org_members",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] }).notNull().default("owner"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

export const xeroConnections = pgTable("xero_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  tenantId: text("tenant_id").notNull().unique(),
  connectionId: text("connection_id"),
  /** One Xero authorisation can cover several tenants with a single rotating refresh token.
   *  Rows sharing a grant_key hold the same token set and are refreshed together under one lock. */
  grantKey: text("grant_key").notNull(),
  encAccess: bytea("enc_access"),
  encRefresh: bytea("enc_refresh"),
  /** Which TOKEN_ENC_KEYS version sealed enc_access/enc_refresh (SECURITY-BUILD §1.4). */
  keyVersion: integer("key_version").notNull().default(1),
  expiresAt: ts("expires_at"),
  scopes: text("scopes").array().notNull().default([]),
  status: text("status", { enum: ["active", "revoked", "error"] }).notNull().default("active"),
  /**
   * When the connection stopped (SECURITY-BUILD §3): disconnected here (revoked) or dropped by Xero (error). The
   * nightly job deletes the business 24 h after a disconnect (30 days after an error). Null while active; rows older
   * than this column fall back to updated_at.
   */
  disconnectedAt: ts("disconnected_at"),
  lastError: text("last_error"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

// ---------- sync ----------

export const syncRuns = pgTable("sync_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  startedAt: ts("started_at").notNull().defaultNow(),
  finishedAt: ts("finished_at"),
  status: text("status", { enum: ["running", "ok", "partial", "error"] }).notNull().default("running"),
  calls: integer("calls").notNull().default(0),
  egressBytes: integer("egress_bytes").notNull().default(0),
  steps: jsonb("steps").$type<RunStep[]>().notNull().default([]),
  error: text("error"),
  /** Value engine §0b: which match model(s) scored this run's v2 ranking, e.g. "default@1" or "default@2;statement:trend@1". */
  modelVersion: text("model_version"),
}, (t) => [
  // One refresh at a time per org: a second concurrent run fails to insert (runRefresh → RefreshBusyError → 409).
  uniqueIndex("sync_runs_one_running").on(t.orgId).where(sql`status = 'running'`),
]);

export type RunStep = { key: string; status: "pending" | "running" | "ok" | "error"; calls?: number; bytes?: number; error?: string };

export const syncCursors = pgTable(
  "sync_cursors",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    endpoint: text("endpoint").notNull(),
    modifiedSince: ts("modified_since"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.endpoint] })],
);

// ---------- chart of accounts & mapping ----------

export const accounts = pgTable(
  "accounts",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    xeroAccountId: uuid("xero_account_id").notNull(),
    code: text("code"),
    name: text("name").notNull(),
    type: text("type").notNull(),
    class: text("class"),
    reportingCode: text("reporting_code"),
    /** v1.1 M: the tagging's label and the account's default tax rate (e.g. INPUT2 = 20% VAT on expenses, NONE). */
    reportingCodeName: text("reporting_code_name"),
    taxType: text("tax_type"),
    systemAccount: text("system_account"),
    status: text("status"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.xeroAccountId] })],
);

export const accountMaps = pgTable(
  "account_maps",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    xeroAccountId: uuid("xero_account_id").notNull(),
    category: text("category").notNull(),
    confidence: real("confidence").notNull(),
    source: text("source", { enum: ["rule", "llm", "confirmed"] }).notNull(),
    ruleId: text("rule_id"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.xeroAccountId] })],
);

// ---------- statements ----------

export const statements = pgTable(
  "statements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => syncRuns.id, { onDelete: "cascade" }),
    /** v1.1 B: *_monthly = one statement per month end (period_to), for trends and the monthly cash flow. */
    kind: text("kind", { enum: ["pl", "bs", "cf", "pl_monthly", "bs_monthly", "cf_monthly"] }).notNull(),
    periodFrom: date("period_from"),
    periodTo: date("period_to").notNull(),
    derived: boolean("derived").notNull().default(false),
    reconciled: boolean("reconciled"),
    reconDiff: money("recon_diff"),
    totals: jsonb("totals").$type<Record<string, number>>().notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("statements_org_kind").on(t.orgId, t.kind, t.createdAt)],
);

export const statementLines = pgTable(
  "statement_lines",
  {
    statementId: uuid("statement_id").notNull().references(() => statements.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    lineKey: text("line_key").notNull(),
    xeroAccountId: uuid("xero_account_id"),
    code: text("code"),
    name: text("name").notNull(),
    section: text("section").notNull(),
    category: text("category"),
    value: money("value").notNull(),
    sort: integer("sort").notNull(),
  },
  (t) => [primaryKey({ columns: [t.statementId, t.lineKey] })],
);

export const trialBalance = pgTable(
  "trial_balance",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => syncRuns.id, { onDelete: "cascade" }),
    xeroAccountId: uuid("xero_account_id").notNull(),
    code: text("code"),
    name: text("name").notNull(),
    ytdDebit: money("ytd_debit").notNull(),
    ytdCredit: money("ytd_credit").notNull(),
    asAt: date("as_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.xeroAccountId] })],
);

// ---------- apps in use (aggregates only — never row-level transactions) ----------

export const supplierSpend = pgTable(
  "supplier_spend",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    contactId: uuid("contact_id").notNull(),
    contactName: text("contact_name").notNull(),
    nameNorm: text("name_norm").notNull(),
    month: date("month").notNull(),
    amount: money("amount").notNull(),
    source: text("source", { enum: ["bill", "bank"] }).notNull(),
    /** Round-2 3a: the latest transaction date in this month (a day), for the 7-day lapsing rule and books_through. */
    lastDate: date("last_date"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.contactId, t.month, t.source] })],
);

export const detectedApps = pgTable(
  "detected_apps",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    spend12m: money("spend_12m").notNull(),
    monthsSeen: integer("months_seen").notNull(),
    lastSeen: date("last_seen").notNull(),
    /** Counts as coverage: state new | active | lapsing | declared (v1.1 C). */
    present: boolean("present").notNull(),
    evidence: jsonb("evidence").notNull(),
    /** v1.1 C: billing cycle, lifecycle state and when the next payment was due (BACKEND §6.1). */
    cycle: text("cycle", { enum: ["monthly", "quarterly", "annual", "unknown"] }),
    state: text("state", { enum: ["new", "active", "lapsing", "inactive", "declared"] }),
    nextExpected: date("next_expected"),
    /** Round-2 3a: the last payment's date (a day, not a month). */
    lastPaidDate: date("last_paid_date"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.appId] })],
);

/** v1.1 C: the user's answers about an app: "still use it", "moved to …", "stopped", "is X replacing Y?". */
export const appStatusAnswers = pgTable("app_status_answers", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  appId: text("app_id").notNull(),
  answer: text("answer", { enum: ["still_use", "moved", "stopped", "replacing", "both", "declared"] }).notNull(),
  replacedByAppId: text("replaced_by_app_id"),
  userId: uuid("user_id"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ---------- flags & recommendations ----------

export const flags = pgTable(
  "flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull().references(() => syncRuns.id, { onDelete: "cascade" }),
    /** v1.1 B: "trend" = a trend signal (debtor/creditor/stock days, cash headroom), line key trend:<key>. */
    statementKind: text("statement_kind", { enum: ["pl", "bs", "cf", "trend"] }).notNull(),
    lineKey: text("line_key").notNull(),
    xeroAccountId: uuid("xero_account_id"),
    ruleId: text("rule_id"),
    ruleVersion: integer("rule_version"),
    value: money("value").notNull(),
    base: money("base").notNull(),
    materiality: real("materiality").notNull(),
    band: text("band", { enum: ["high", "medium", "low"] }).notNull(),
    coverageGap: real("coverage_gap").notNull(),
    strength: real("strength").notNull(),
    state: text("state", { enum: ["flagged", "covered", "fine", "marked_fine", "snoozed", "queued"] }).notNull(),
    evidence: jsonb("evidence").notNull(),
    /** Value engine §1: hours a month spent on this line by hand, and the signals behind it (debug: cap, parts). */
    manualHoursMonth: real("manual_hours_month"),
    hoursDetail: jsonb("hours_detail"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("flags_org_run").on(t.orgId, t.runId),
    index("flags_org_line").on(t.orgId, t.lineKey),
    // One flag per line per run; recomputes update in place so flag ids (and feedback) survive.
    unique("flags_run_line").on(t.runId, t.lineKey),
  ],
);

export const recommendations = pgTable(
  "recommendations",
  {
    flagId: uuid("flag_id").notNull().references(() => flags.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    rank: integer("rank").notNull(),
    match: real("match").notNull(),
    components: jsonb("components").notNull(),
    inUse: boolean("in_use").notNull(),
    /** v1.1 F: "add" | "change"; null for the app already in use. */
    kind: text("kind", { enum: ["add", "change"] }),
    reason: text("reason").notNull(),
  },
  (t) => [primaryKey({ columns: [t.flagId, t.appId] })],
);

/**
 * ENGINE-V2 §1.3 shadow mode: engine v2's ranking for the same flags, kept apart from `recommendations` (what customers
 * see) so the two can be compared. app_id is a catalogue id or a Xero listing id (xa-… / ext-…). components holds the
 * v2 parts (raw, normalised, weight, contribution, missing) for the dev panel.
 */
export const recommendationsV2 = pgTable(
  "recommendations_v2",
  {
    flagId: uuid("flag_id").notNull().references(() => flags.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    rank: integer("rank").notNull(),
    match: real("match").notNull(),
    components: jsonb("components").notNull(),
    inUse: boolean("in_use").notNull(),
    kind: text("kind", { enum: ["add", "change"] }),
    reason: text("reason").notNull(),
    /** Value engine §0b: factor values 0–1 (server only; the API sends levels). */
    factors: jsonb("factors"),
    /** Value engine §1–2 (null when the line has no manual-hours estimate). */
    hoursSavedMonth: real("hours_saved_month"),
    grossValueYear: real("gross_value_year"),
    appCostYear: real("app_cost_year"),
    netValueYear: real("net_value_year"),
    paybackMonths: real("payback_months"),
    priceKnown: boolean("price_known"),
  },
  (t) => [primaryKey({ columns: [t.flagId, t.appId] })],
);

/**
 * ENGINE-V2 Phase 0/1: the Xero app database (global, read-only to the app role), loaded from
 * data/xero-apps/listings.json by `pnpm appdb:load`. `data` is the canonical XeroAppListing (lib/appdb/schema.ts).
 */
export const xeroAppListings = pgTable("xero_app_listings", {
  listingId: text("listing_id").primaryKey(),
  name: text("name").notNull(),
  data: jsonb("data").notNull(),
  capturedAt: text("captured_at").notNull(),
  loadedAt: ts("loaded_at").notNull().defaultNow(),
});

export const flagFeedback = pgTable("flag_feedback", {
  id: uuid("id").primaryKey().defaultRandom(),
  flagId: uuid("flag_id").notNull().references(() => flags.id, { onDelete: "cascade" }),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  userId: uuid("user_id"),
  lineKey: text("line_key").notNull(),
  ruleId: text("rule_id"),
  ruleVersion: integer("rule_version"),
  /** v1.1 D. "no" is the pre-v1.1 "Not a problem" and counts as no_app_needed. */
  answer: text("answer", { enum: ["yes", "no", "already_use_app", "no_app_needed", "numbers_wrong", "not_now"] }).notNull(),
  /** already_use_app: the app they named (a catalogue id, or free text when we don't know it). */
  appId: text("app_id"),
  appName: text("app_name"),
  /** UI-SPEC §5.7a: why "The numbers are wrong" (wrong_category | figure_mismatch | one_off | miscoded). */
  subReason: text("sub_reason", { enum: ["wrong_category", "figure_mismatch", "one_off", "miscoded"] }),
  note: text("note"),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const lineOverrides = pgTable(
  "line_overrides",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    lineKey: text("line_key").notNull(),
    ruleId: text("rule_id").notNull(),
    /** v1.1 D: marked_fine (no app needed) | snoozed (not now, until `until`) | queued (numbers wrong) | declared (an app they use covers it). */
    state: text("state", { enum: ["marked_fine", "snoozed", "queued", "declared"] }).notNull().default("marked_fine"),
    until: date("until"),
    appId: text("app_id"),
    userId: uuid("user_id"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.lineKey, t.ruleId] })],
);

// ---------- catalogue (global) ----------

export const apps = pgTable("apps", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  website: text("website"),
  categories: text("categories").array().notNull(),
  markets: text("markets").array().notNull(),
  crawl: jsonb("crawl"),
  sample: boolean("sample").notNull().default(true),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const fingerprints = pgTable(
  "fingerprints",
  {
    appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
    pattern: text("pattern").notNull(),
    kind: text("kind", { enum: ["name", "alias"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.appId, t.pattern] })],
);

export const integrations = pgTable(
  "integrations",
  {
    fromApp: text("from_app").notNull(),
    toApp: text("to_app").notNull(),
    kind: text("kind", { enum: ["native", "via_app", "csv"] }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.fromApp, t.toApp] })],
);

export const appFacts = pgTable(
  "app_facts",
  {
    appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
    field: text("field").notNull(),
    value: jsonb("value"),
    state: text("state", { enum: ["verified", "found", "missing", "conflicting", "stale"] }).notNull(),
    quote: text("quote"),
    sourceUrl: text("source_url"),
    checkedAt: ts("checked_at"),
    checkedBy: text("checked_by"),
    sample: boolean("sample").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.appId, t.field] })],
);

export const crawlPages = pgTable(
  "crawl_pages",
  {
    appId: text("app_id").notNull().references(() => apps.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    url: text("url").notNull(),
    fetchedAt: ts("fetched_at").notNull().defaultNow(),
    status: text("status", { enum: ["ok", "blocked", "error"] }).notNull(),
    textHash: text("text_hash"),
    text: text("text"),
  },
  (t) => [primaryKey({ columns: [t.appId, t.kind] })],
);

// ---------- org extras ----------

export const orgEssentials = pgTable(
  "org_essentials",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    key: text("key").notNull(),
    covered: boolean("covered").notNull().default(false),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

export const shortlist = pgTable(
  "shortlist",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    lineKey: text("line_key").notNull().default(""),
    addedBy: uuid("added_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.appId, t.lineKey] })],
);

/** A person accepted an unreconciled cash flow (BACKEND.md §9). Applies only while the difference is unchanged. */
export const cashflowAcceptances = pgTable(
  "cashflow_acceptances",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    periodTo: date("period_to").notNull(),
    diff: money("diff").notNull(),
    note: text("note").notNull(),
    acceptedBy: text("accepted_by").notNull(),
    acceptedAt: ts("accepted_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.periodTo] })],
);

// ---------- after install (CLAUDE.md §7.6) ----------

/** An app the business started using for a line: marked by a user, or seen in bills after we recommended it. */
export const installs = pgTable(
  "installs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    /** The flagged line it was meant to fix, if any. */
    lineKey: text("line_key"),
    /** The line as it stood when the app went in: the yardstick for day 90. */
    baseline: jsonb("baseline").$type<InstallBaseline>().notNull(),
    source: text("source", { enum: ["user", "detected"] }).notNull(),
    installedOn: date("installed_on").notNull(),
    renewalOn: date("renewal_on"),
    status: text("status", { enum: ["active", "removed"] }).notNull().default("active"),
    createdBy: uuid("created_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [unique("installs_org_app").on(t.orgId, t.appId)],
);

export type InstallBaseline = { lineValue: number | null; lineState: string | null; lineName: string | null; runId: string | null };
export type CheckinKind = "d7" | "d30" | "d90" | "renewal";
export type CheckinResult = { headline: string; detail?: string; numbers?: Record<string, number | null> };

export const checkins = pgTable(
  "checkins",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    installId: uuid("install_id").notNull().references(() => installs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["d7", "d30", "d90", "renewal"] }).notNull(),
    dueOn: date("due_on").notNull(),
    status: text("status", { enum: ["pending", "ok", "not_yet", "failed", "info"] }).notNull().default("pending"),
    result: jsonb("result").$type<CheckinResult>(),
    checkedAt: ts("checked_at"),
  },
  (t) => [primaryKey({ columns: [t.installId, t.kind] }), index("checkins_due").on(t.status, t.dueOn)],
);

// ---------- peer prices (CLAUDE.md §7.3b; plain statistics, 10+ businesses, opt-in) ----------

/**
 * What each consenting business pays each detected app per month. Cross-tenant by design, so the app role has
 * no access: only the owner connection reads it, and only aggregates of 10+ businesses leave lib/prices.
 */
export const priceObservations = pgTable(
  "price_observations",
  {
    appId: text("app_id").notNull(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    month: date("month").notNull(),
    amount: money("amount").notNull(),
    sizeBand: text("size_band"),
    industry: text("industry"),
  },
  (t) => [primaryKey({ columns: [t.appId, t.orgId, t.month] })],
);

// ---------- verified reviews (CLAUDE.md §7.5; UK DMCC Act 2024) ----------

export type ReviewScores = { setup: number; support: number; value: number; xero_sync: number };

/**
 * One review per business per app. Only allowed when the app's bills show in the reviewer's own ledger for 2+
 * months. Every review is checked by a person before it is public (status), and every change is in audit_log.
 * We never write or seed reviews. Sample orgs' reviews are never public.
 */
export const reviews = pgTable(
  "reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    userId: uuid("user_id"),
    role: text("role").notNull(),
    scores: jsonb("scores").$type<ReviewScores>().notNull(),
    priceBand: text("price_band"),
    body: text("body").notNull(),
    /** Months of bills from the app in this ledger when the review was written: the "verified" badge. */
    verifiedMonths: integer("verified_months").notNull(),
    /** Shown on the review when true (DMCC). No incentive scheme runs yet, so always false for now. */
    incentivised: boolean("incentivised").notNull().default(false),
    status: text("status", { enum: ["pending", "published", "rejected", "withdrawn"] }).notNull().default("pending"),
    sample: boolean("sample").notNull().default(false),
    createdAt: ts("created_at").notNull().defaultNow(),
    publishedAt: ts("published_at"),
  },
  (t) => [unique("reviews_org_app").on(t.orgId, t.appId), index("reviews_app_status").on(t.appId, t.status)],
);

/** The 90-day "support after go-live" re-rate. */
export const reviewFollowups = pgTable(
  "review_followups",
  {
    reviewId: uuid("review_id").notNull().references(() => reviews.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    day: integer("day").notNull(),
    supportScore: integer("support_score").notNull(),
    note: text("note"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.reviewId, t.day] })],
);

/** A vendor's public reply, entered by our team once the vendor is verified. Vendors can't edit, hide or reorder reviews. */
export const vendorReplies = pgTable("vendor_replies", {
  reviewId: uuid("review_id").primaryKey().references(() => reviews.id, { onDelete: "cascade" }),
  vendorName: text("vendor_name").notNull(),
  body: text("body").notNull(),
  enteredBy: text("entered_by").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

// ---------- quote requests (CLAUDE.md §7.3b "Where prices come from" #3) ----------

/** What the business tells vendors when asking for a quote. Never ledger amounts or transactions. */
export type QuoteSituation = {
  industry: string | null;
  sizeBand: string | null;
  markets: string[];
  sites: number | null;
  headcount: number | null;
  keeps: string[];
  mustHaves: string | null;
};

export const quoteRequests = pgTable("quote_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
  lineKey: text("line_key"),
  appIds: text("app_ids").array().notNull(),
  situation: jsonb("situation").$type<QuoteSituation>().notNull(),
  /** Where vendors should reply (the user's email, given by them for this request). */
  replyTo: text("reply_to").notNull(),
  createdBy: uuid("created_by"),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** Set when our team has sent the request to the vendors. */
  sentAt: ts("sent_at"),
});

export const quoteReplies = pgTable(
  "quote_replies",
  {
    requestId: uuid("request_id").notNull().references(() => quoteRequests.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    priceMonthly: money("price_monthly"),
    priceText: text("price_text").notNull(),
    terms: jsonb("terms").$type<Record<string, string>>().notNull().default({}),
    receivedAt: ts("received_at").notNull(),
    enteredBy: text("entered_by").notNull(),
  },
  (t) => [primaryKey({ columns: [t.requestId, t.appId] })],
);

// ---------- practice plan (CLAUDE.md §1 "Who pays", "Firm UX"; BACKEND.md §18) ----------
// Firm tables span many client orgs, so the app role has no access: lib/firms reads them on the owner connection
// after checking firm membership. Client data itself is still read per org through withOrg (RLS).

export const firms = pgTable("firms", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

export const firmMembers = pgTable(
  "firm_members",
  {
    firmId: uuid("firm_id").notNull().references(() => firms.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ["owner", "member"] }).notNull().default("member"),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.userId] })],
);

/** A client business the firm looks after. Added by someone who is a member of that org (they connected it). */
export const firmOrgs = pgTable(
  "firm_orgs",
  {
    firmId: uuid("firm_id").notNull().references(() => firms.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by"),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.orgId] })],
);

/** Join link for colleagues (sign-in stays "Sign in with Xero"). Single use, expires. */
export const firmInvites = pgTable("firm_invites", {
  token: text("token").primaryKey(),
  firmId: uuid("firm_id").notNull().references(() => firms.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by"),
  expiresAt: ts("expires_at").notNull(),
  usedBy: uuid("used_by"),
  usedAt: ts("used_at"),
});

/** The firm's standard app per finance job, per industry. Clients that differ are flagged as drifting. */
export const playbooks = pgTable(
  "playbooks",
  {
    firmId: uuid("firm_id").notNull().references(() => firms.id, { onDelete: "cascade" }),
    industry: text("industry").notNull(),
    jobKey: text("job_key").notNull(),
    appId: text("app_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.firmId, t.industry, t.jobKey] })],
);

export type ProposalItem = { n: number; kind: "add" | "change" | "fix"; // "fix" only on proposals drafted before v1.1
  fn: string; title: string; why: string; atStake: number; lines: string[] };

/** A firm-branded list of fixes for one client, shared by link. The client ticks the fixes they want. */
export const proposals = pgTable(
  "proposals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    firmId: uuid("firm_id").notNull().references(() => firms.id, { onDelete: "cascade" }),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    token: text("token").notNull().unique(),
    items: jsonb("items").$type<ProposalItem[]>().notNull(),
    chosen: jsonb("chosen").$type<number[]>().notNull().default([]),
    feeText: text("fee_text"),
    status: text("status", { enum: ["draft", "sent", "accepted", "withdrawn"] }).notNull().default("draft"),
    createdBy: uuid("created_by"),
    createdAt: ts("created_at").notNull().defaultNow(),
    sentAt: ts("sent_at"),
    respondedAt: ts("responded_at"),
    expiresAt: ts("expires_at"),
  },
  (t) => [index("proposals_firm").on(t.firmId, t.status)],
);

// ---------- people-in-the-loop ----------

export const reviewQueue = pgTable(
  "review_queue",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
    ref: jsonb("ref").notNull(),
    refHash: text("ref_hash").notNull(),
    reason: text("reason").notNull(),
    /** Round-2 3b: "high" sorts first (e.g. Xero shows a different figure from the one we hold). */
    priority: text("priority", { enum: ["high", "normal"] }).notNull().default("normal"),
    status: text("status", { enum: ["open", "done", "dismissed"] }).notNull().default("open"),
    assignee: text("assignee"),
    resolution: jsonb("resolution"),
    createdAt: ts("created_at").notNull().defaultNow(),
    resolvedAt: ts("resolved_at"),
  },
  (t) => [unique("review_queue_kind_ref").on(t.kind, t.refHash), index("review_queue_open").on(t.status, t.createdAt)],
);

/**
 * Append-only, hash-chained (SECURITY-BUILD §5.1, migration 0031). A BEFORE INSERT trigger sets seq, prev_hash and
 * hash under a lock, so callers never set them; UPDATE is refused, and DELETE only for rows over 13 months old.
 * `pnpm audit:verify` (lib/audit/verify) recomputes the chain.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actor: text("actor").notNull(),
    action: text("action").notNull(),
    target: jsonb("target").notNull(),
    at: ts("at").notNull().defaultNow(),
    /** Chain order (set by the trigger; ids can commit out of order). */
    seq: bigint("seq", { mode: "number" }).unique("audit_log_seq_unique"),
    prevHash: text("prev_hash"),
    hash: text("hash"),
  },
  // Security alerts count recent rows of one event (SECURITY-BUILD §5.3).
  (t) => [index("audit_log_action_at").on(t.action, t.at)],
);

/** Tables that hold one org's data. RLS is enabled on each (see the rls migration). */
// ---------- billing (v1.1 E) and review rewards (v1.1 O). Owner connection only: RLS on, no grant. ----------

/**
 * NEXT-STEPS P0.2: what a /demo guest did (feedback, shortlist). Owner connection only. Kept 24 hours, then purged
 * by the nightly cron. Never written to flag_feedback or shortlist, so it can't reach any metric or the shared org.
 */
export const guestActions = pgTable(
  "guest_actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    guestId: uuid("guest_id").notNull(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    kind: text("kind", { enum: ["feedback", "shortlist"] }).notNull(),
    flagId: uuid("flag_id"),
    appId: text("app_id"),
    lineKey: text("line_key"),
    payload: jsonb("payload").notNull().default({}),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("guest_actions_guest").on(t.guestId, t.createdAt)],
);

/** UI-SPEC §5.1 waitlist. Owner connection only. One row per email (lowercased); consent time recorded. */
export const waitlist = pgTable("waitlist", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  company: text("company").notNull(),
  role: text("role").notNull(),
  industry: text("industry").notNull(),
  consentAt: ts("consent_at").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
  /** NEXT-STEPS P0.5: an admin let this email connect real Xero while ACCESS_MODE=invite. */
  approvedAt: ts("approved_at"),
  approvedBy: text("approved_by"),
});

/** NEXT-STEPS P0.5: invite codes for testers (ACCESS_MODE=invite). Owner connection only. */
export const accessCodes = pgTable("access_codes", {
  code: text("code").primaryKey(),
  note: text("note"),
  maxUses: integer("max_uses").notNull().default(1),
  uses: integer("uses").notNull().default(0),
  expiresAt: ts("expires_at"),
  createdBy: text("created_by").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/** One Stripe subscription per org or firm. Card details never reach us. */
export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").primaryKey().defaultRandom(),
  orgId: uuid("org_id").references(() => orgs.id, { onDelete: "cascade" }),
  firmId: uuid("firm_id"),
  stripeCustomerId: text("stripe_customer_id").notNull(),
  stripeSubscriptionId: text("stripe_subscription_id").notNull().unique(),
  plan: text("plan").notNull(),
  status: text("status").notNull(),
  currentPeriodEnd: ts("current_period_end"),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

/** Each Stripe webhook event once: ids, type and statuses only (no card or address data). */
export const paymentsLog = pgTable("payments_log", {
  id: uuid("id").primaryKey().defaultRandom(),
  stripeEventId: text("stripe_event_id").notNull().unique(),
  type: text("type").notNull(),
  payloadSummary: jsonb("payload_summary").notNull(),
  createdAt: ts("created_at").notNull().defaultNow(),
});

/**
 * v1.1 O ("activators", 3.0): free months earned for approved reviews. Table only; nothing grants rewards yet.
 * TODO(CHANGES-v1.1.md §4 item 3): threshold OPEN (proposed 3 approved reviews = 1 free month, max 3 a year).
 */
export const rewardLedger = pgTable("reward_ledger", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  reviewsCounted: integer("reviews_counted").notNull(),
  monthsGranted: integer("months_granted").notNull(),
  grantedAt: ts("granted_at").notNull().defaultNow(),
});

/**
 * Round-2 3f (NEXT-STEPS P2.14): things a person gave back (reviews, answers, missing apps, corrections), so the
 * "activators" reward can count them later. Table only: the contributions model and the threshold (5) are still OPEN
 * with the founders, so nothing writes rows or grants rewards yet. Owner-only (RLS on, no app-role grant).
 */
export const contributions = pgTable(
  "contributions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    orgId: uuid("org_id").references(() => orgs.id, { onDelete: "set null" }),
    kind: text("kind", { enum: ["review", "app_answer", "flag_feedback", "missing_app", "integration_edge", "fact_correction"] }).notNull(),
    /** Id of the row it came from (a review, an answer…), as text so any table fits. */
    refId: text("ref_id").notNull(),
    status: text("status", { enum: ["pending", "approved", "rejected"] }).notNull().default("pending"),
    createdAt: ts("created_at").notNull().defaultNow(),
    decidedAt: ts("decided_at"),
  },
  (t) => [uniqueIndex("contributions_ref").on(t.kind, t.refId), index("contributions_user").on(t.userId, t.createdAt)],
);

/**
 * NEXT-STEPS P2.14: every lifecycle change of a detected app (new → active → lapsing → inactive, declared), written
 * by detection when the state differs from the last run's. `state` null = the app no longer appears at all.
 * detected_apps is rewritten each run, so this is the only record of how an app's state moved over time.
 */
export const appStateHistory = pgTable(
  "app_state_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    appId: text("app_id").notNull(),
    fromState: text("from_state"),
    state: text("state"),
    changedAt: ts("changed_at").notNull().defaultNow(),
  },
  (t) => [index("app_state_history_app").on(t.orgId, t.appId, t.changedAt)],
);

export const TENANT_TABLES = [
  "orgs",
  "org_members",
  "xero_connections",
  "sync_runs",
  "sync_cursors",
  "accounts",
  "account_maps",
  "statements",
  "statement_lines",
  "trial_balance",
  "supplier_spend",
  "detected_apps",
  "app_status_answers",
  "flags",
  "recommendations",
  "flag_feedback",
  "line_overrides",
  "org_essentials",
  "shortlist",
  "cashflow_acceptances",
  "installs",
  "checkins",
  "reviews",
  "review_followups",
  "quote_requests",
  "quote_replies",
  "app_state_history",
] as const;

/**
 * Value engine §0b: the private match model. Weights live here, never in the client bundle or an API response.
 * Global, owner connection only (RLS on, no grant to the app role). One active model per segment.
 * `weights`: { line_size, job_fit, quality, price_fit } summing to 1. `sub_weights`: { job_fit: {...}, quality: {...} },
 * each summing to 1 (lib/match-model/validate.ts).
 */
export const matchModels = pgTable(
  "match_models",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    version: integer("version").notNull(),
    /** "default", "industry:<key>", "revenue:<band>" or "statement:<kind>" (lib/match-model/segments.ts). */
    segment: text("segment").notNull().default("default"),
    weights: jsonb("weights").notNull(),
    subWeights: jsonb("sub_weights").notNull(),
    status: text("status", { enum: ["draft", "active", "retired"] }).notNull().default("draft"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    notes: text("notes"),
    createdAt: ts("created_at").notNull().defaultNow(),
    activatedAt: ts("activated_at"),
  },
  (t) => [
    uniqueIndex("match_models_segment_version").on(t.segment, t.version),
    uniqueIndex("match_models_one_active").on(t.segment).where(sql`status = 'active'`),
  ],
);

/**
 * Value engine §0b: the answer key for the match-model preview. An admin marks whether an app fits a line
 * ("Fits" / "Doesn't"). Owner connection only.
 */
export const matchModelLabels = pgTable(
  "match_model_labels",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    lineKey: text("line_key").notNull(),
    appId: text("app_id").notNull(),
    fits: boolean("fits").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.lineKey, t.appId] })],
);

/**
 * Value engine §1/§3: activity counts per account code over the last 12 months (lib/activity). Counts only: no
 * narrations, no invoice or bank rows. `data` = AccountActivity minus code (lib/value/hours.ts).
 */
export const accountActivity = pgTable(
  "account_activity",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    code: text("code").notNull(),
    data: jsonb("data").notNull(),
    computedAt: ts("computed_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.code] })],
);

/** Value engine §1: business-wide activity (overdue debtor contacts) and when the counts were last made. */
export const orgActivity = pgTable("org_activity", {
  orgId: uuid("org_id").primaryKey().references(() => orgs.id, { onDelete: "cascade" }),
  computedAt: ts("computed_at").notNull().defaultNow(),
  overdueContacts: integer("overdue_contacts").notNull().default(0),
  /** Calls made, History calls, pages; never amounts. */
  detail: jsonb("detail").notNull().default({}),
});

/**
 * Value engine §3: one row per manual journal in the last 12 months, kept so re-syncs can use If-Modified-Since.
 * The narration is never stored: only a hash of its normalised pattern. `lines` = [{ code, abs }].
 * `creator_*` caches the History check by journal id + updated time.
 */
export const manualJournalsLite = pgTable(
  "manual_journals_lite",
  {
    orgId: uuid("org_id").notNull().references(() => orgs.id, { onDelete: "cascade" }),
    journalId: text("journal_id").notNull(),
    date: date("date").notNull(),
    status: text("status").notNull(),
    patternHash: text("pattern_hash"),
    lines: jsonb("lines").notNull(),
    updatedUtc: ts("updated_utc"),
    creatorKind: text("creator_kind", { enum: ["app", "person", "unknown"] }),
    creatorApp: text("creator_app"),
    creatorCheckedFor: ts("creator_checked_for"),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.journalId] })],
);
