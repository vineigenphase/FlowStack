# Value engine: Phase 0 report (22 Dec 2026)

Brief: owner's "private match model, value-saved engine, manual-journal signals and free-trial gating".
The owner asked for all phases to run overnight, so this report was written and the build carried on without a stop.
Every decision below that departs from the brief is also listed in "Conflicts and decisions".

## Where things are

| What | Where |
|---|---|
| v2 weights and sub-weights | `catalog/rules.yaml` → `scoring_v2` (schema `ScoringV2` in `lib/catalog/load.ts`) |
| v2 scoring of one line | `lib/rank/v2/score.ts` `rankLine()` (pure); inputs in `lib/rank/v2/*.ts` |
| v2 over a run's flags | `lib/rank/v2/run.ts` `rankFlagsV2()`, called from `lib/signals/run.ts` `computeFlags()` (shadow mode, stored in `recommendations_v2`) |
| Flags and their signals | `lib/signals/compute.ts` `computeFlags()` (pure, v1); trends in `lib/signals/trends.ts`; orchestration in `lib/signals/run.ts` |
| Dev trace / what-if | `lib/rank/v2/trace.ts`, `lib/rank/v2/dev.ts`, `app/api/dev/engine/[org]/[lineKey]`, `components/dev/dev-tools.tsx` |
| Admin view of the weights | `app/admin/engine-v2/page.tsx` (reads `scoring_v2`) |
| Customer API | `lib/api/contract.ts` (`statement`, `lineDetail`, `summary`), types in `lib/api/types.ts` |
| Which engine customers see | `ENGINE_VERSION` (`lib/env.ts`), default and prod `v1` |

## Hours estimates today

There aren't any. Nothing estimates hours (`lib/firms/index.ts` says "hours need transaction volumes: out of 1.0, BACKEND D7").
The prototype's `hours_saved = line_manual_hours × (0.35 + 0.65 × job_fit)` is new.

## Xero calls at sync time (`lib/sync/refresh.ts`, `lib/xero/endpoints.ts`)

| Step | Call | Notes |
|---|---|---|
| organisation | `GET /Organisation` | |
| accounts | `GET /Accounts` | |
| reports | `GET /Reports/ProfitAndLoss` (period + 12 monthly), `/Reports/BalanceSheet` (close, open, 12 monthly), `/Reports/TrialBalance` | |
| apps | `GET /Invoices` `Type=="ACCPAY"`, `summaryOnly=true`, paged 1,000, If-Modified-Since; `GET /BankTransactions` `Type=="SPEND"`, paged | Rows yielded, never stored; per-supplier monthly spend kept |

Scopes requested (default `XERO_SCOPES`): `openid profile email offline_access accounting.settings.read accounting.contacts.read
accounting.reports.profitandloss.read accounting.reports.balancesheet.read accounting.reports.trialbalance.read
accounting.reports.aged.read accounting.invoices.read accounting.banktransactions.read`.
`accounting.contacts.read` and `accounting.reports.aged.read` are requested but never called (owner-actions, Phase 7).

## Result shape the UI gets today

`LineDetail.recommendations[]` (`lib/api/types.ts`):

```ts
{ rank, app: AppCard, match /* 0–100, rounded */,
  components: { strength, fit, peers, price },   // 0–1 each
  weights:    { strength, fit, peers, price },   // 0.50 / 0.35 / 0.10 / 0.05  ← leaks the model
  reason, inUse, kind }
```

`Statement.sections[].lines[]` carries `topApp: { id, name, match }`. `Summary` carries `atStake` (Σ |flagged P&L costs|), no hours or £ saved.
These come from engine **v1** (`recommendations`), not v2.

## Conflicts and decisions

1. **Branch base.** The brief says branch from `main`. `main` (c1dd2e9) does not have the security build (22 commits on `dev`,
   incl. migrations 0026–0031). Branching from `main` would re-introduce the open redirect and drop Phases 1–7.
   **Decision:** `value-engine` is branched from `dev` (48ed14d). It merges into `dev`, then `main`, as before.
2. **The customer API already leaks the weights.** `Recommendation.weights` and `components` (v1) go to the browser today.
   **Decision:** removed from the contract; replaced with `factors` levels (0–3) per the brief, for v1 and v2.
3. **Factor names differ.** Brief: `line_size / job_fit / quality / price_fit`. Code: `strength / fit / quality / price`,
   and the code's `fit` = 0.60 × integration_fit + 0.40 × job_fit. **Decision:** the stored model uses the brief's names;
   the brief's `job_fit` factor = the code's `fit` (integration + category + functions + keywords + industry), and its
   sub-weights are stored flat (integration 0.60, category 0.14, functions 0.12, keywords 0.08, industry 0.06 = 1).
   Mapped to `ScoringV2` in one place (`lib/match-model/to-scoring.ts`).
4. **`job_fit` in the hours formula.** The brief says "the v2 job sub-score". **Decision:** the code's job sub-score
   (category, functions, keywords, industry; not integration), 0–1. Changeable in one line in `lib/value/hours.ts`.
5. **Customers see v1, not v2.** Hours and £ need v2's job sub-score. **Decision:** value is computed on v2 results at sync
   time and stored on `recommendations_v2`. The customer API serves v2 recommendations (with value) when
   `ENGINE_VERSION=v2`; on v1 the value fields are null and the factor levels come from v1's components.
   Switching prod to v2 stays an owner action.
6. **No "accuracy lab".** There's no answer key or Fits/Doesn't marks in the repo. **Decision:** the match-model preview
   compares draft vs active on a real (or sample) org's latest run: top-pick changes and per-line before/after.
   Top-5 accuracy is shown against `match_model_labels` (new, empty table, admin-written "fits / doesn't" marks), and
   reads "no answer key yet" until it has rows. The auto-calibration (optional step 5) is not built.
7. **Bills don't say which account they hit.** The apps step fetches bills with `summaryOnly=true` and incrementally.
   **Decision:** a separate `activity` step makes a full 12-month count of bills, sales invoices, bank lines and manual
   journals (with line items, counts only kept), at most once every 7 days per org (configurable).
8. **"Bills entered (no app source)" / "sales invoices raised by hand".** Xero invoices carry no "created by app" field.
   **Decision:** all bills and sales invoices are counted; flagged in NOTES as an over-count until History is sampled.
9. **Aged receivables.** Xero's aged report is per contact (one call each). **Decision:** overdue contacts are counted from
   ACCREC invoices (`AmountDue > 0`, `DueDate` before the as-at date). `accounting.reports.aged.read` stays unused.
10. **Manual-journal History `User` field.** Not checked: no browser/Xero login here. **Decision:** the automated-by check
    is built behind `MJ_HISTORY=on` (off by default), with a pattern list in config. Owner checks the demo company first.
11. **KPI lines = trend lines.** The statements are `pl | bs | cf`; KPIs with recommendations are the trend signals
    (`trend:debtor_days` etc.). Trial sees those only.
12. **Plans.** `orgs` has no plan; Stripe plans are `monthly | annual | audit_only`. **Decision:** new `orgs.plan`
    (`trial | business | group`) and `orgs.trial_ends_at`; design partners and active subscriptions count as `business`.
13. **The admin dev tools' what-if panel** computes matches from weights in the browser bundle.
    **Decision:** removed; tuning moves to `/admin/match-model` (server-rendered). The trace table no longer shows weights.
