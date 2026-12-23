# Value engine: owner actions

Branch `value-engine`, cut from `dev` at 48ed14d. Not merged. Nothing has been applied to any database.

## Before merging

1. ~~Run the test suites.~~ Done 22 Dec: 687/687 in two batches, eslint and tsc clean, eval gate passes.
2. ~~Regenerate the API examples.~~ Done (`pnpm mocks`, in-memory database).
3. ~~Build and run `pnpm privacy:bundle`.~~ Done 22 Dec locally: `next build` ok, 47 bundle files scanned, 0 findings; `security:check` ok. CI now runs the same; check its first run builds without secrets.

## Xero

4. **Add `accounting.manualjournals.read`** to the app in the Xero developer portal, and add it to `XERO_SCOPES` on Vercel (preview, then prod). Existing connections keep working without it: manual journals are only read when the connection's granted scopes include it. Each business picks it up when it reconnects.
5. **Check the History `User` field** in the Xero demo company. See what it shows for a journal posted by an app, against one keyed in Xero. Only then set `MJ_HISTORY=on`. Until then nothing calls `/ManualJournals/{id}/History`, and "Already handled by" comes only from detected apps.
6. **Optional:** set `MJ_APP_PATTERNS`, extra creator names (comma-separated) that count as an app.

## Database (preview first, then prod at merge)

7. **Run `pnpm db:migrate` on the Neon preview branch.** This adds:
   - **0032**: `match_models` and `match_model_labels` (owner-only, RLS on, no app grant) and `sync_runs.model_version`.
   - **0033**: `orgs.plan`, `trial_ends_at` and `planning_hire`; the value columns on `flags` and `recommendations_v2`; `account_activity`, `org_activity` and `manual_journals_lite` (tenant RLS).
   - **0033 also sets every existing org to `plan = 'business'`.** This grandfathers today's businesses. New connections start a 14-day trial. Decide whether that's right before prod.
8. **Prod:** migrations don't run on deploy. Run `pnpm db:migrate` against prod as the merge deploys, then `pnpm audit:verify`. Stop if the laptop has under 2 GB free RAM.

## Decisions

8a. **When a trial ends: DECIDED (owner, 23 Dec 2026)** — it goes straight to choosing a plan. Built on `app-ui`: every org page except Billing and Settings redirects to `/app/[org]/billing?trial=ended`, and every org data API route answers 402 `BILLING_REQUIRED` (Settings, export, disconnect and subscription stay open). A trial with no `trial_ends_at` never ends. **Prices must be set (catalog/plans.yaml + Stripe) before the first new trial ends, 14 days after the first post-deploy connection, or that business sees "Plans coming soon" with no way forward.**
9. **Trial length and what a trial sees.** Today it's 14 days (`lib/plan/index.ts`, `TRIAL_DAYS`), and KPI/trend lines only (`TRIAL_KINDS`). P&L, balance sheet and cash flow are locked, with a "See plans" link and "about £x a year more than the KPIs show".
10. **Value constants** (`catalog/value.yaml`, server only): salary £55,000, employer NI 15% over £5,000, pension 5%, overhead 10% (loaded cost £70,750), 37.5 hours a week, 45.4 working weeks (1,702.5 hours a year), realisation 0.75, 3 seats for per-user prices. The minutes per item are first guesses: manual journal 20, bill 4, sales invoice 3, bank line 2, recurring schedule 90 a month, overdue contact 10 a month. Confirm these or change them. They take effect from the next refresh.
11. **First active match model.** Open `/admin/match-model` and press "Store the seed as version 1". Until then every run uses the rules.yaml seed and records `default@seed`. Label some lines "Fits" or "Doesn't" to build the answer key the preview scores against.
12. **`ENGINE_VERSION=v2`** shows £ on every line. On v1 the value is joined from the v2 twin by flag and app, so lines where v1 and v2 pick different apps show no £ for those apps.
