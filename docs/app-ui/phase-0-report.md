# App UI merge: Phase 0 report

Brief: "FlowStack: merge the new app UI into a Vercel project" (pasted 23 Dec 2026). UI source: the artifact "FlowStack app (dev)" (`index.html` plus `data.json` and the logo files, 1,240 lines). Branch `app-ui`, cut from `value-engine` (2002456+): the new UI needs the value engine's API fields. Nothing has been built yet.

## 1. Current routes and components

Each route under `app/app/[org]/` also has `loading.tsx` and `error.tsx`.

| Route | Page reads | Client components |
|---|---|---|
| `layout.tsx` (shell) | `lib/auth/session`, `lib/me`, `adminDb` (orgs for the switcher) | `org-nav`, `org-switcher`, `xero-button`, `xero-connection`, `report-problem`, `sign-out`, `dev/dev-mount`, `legal` |
| `/app/[org]` | `summaryView`, `kpiView` (`lib/read/views`); `lib/detect/status`; catalogue | `refresh-button`, `app-questions` |
| `/app/[org]/statements/[kind]` (pl, bs, cf) | `statementView` (locked object on trial) | none |
| `/app/[org]/lines/[lineKey]` | `lineView` (served recs with factor levels and value), `lib/rank/priority` + `priority-data`, `lib/quotes`, `lib/demo` | `feedback-buttons`, `post-button`, `quote-form` |
| `/app/[org]/map` | `stackMapView`, `lib/map/build` | none |
| `/app/[org]/ask` | settings (`askAi`), env | `ask-box` |
| `/app/[org]/after` | `afterInstallView`, `lib/checkins` | `date-form`, `post-button` |
| `/app/[org]/reviews` | `lib/reviews` | `review-form`, `post-button` |
| `/app/[org]/settings` | `settingsOf` (contract), `lib/orgs/settings`, `lib/prices` | `settings-form`, `theme-toggle`, `xero-connection`, `your-data`, `active-sessions` |
| `/app/[org]/billing` | `plansView`, `lib/billing` (Stripe, test mode) | `billing-box` |
| `/apps` | `lib/catalog/directory`, `appValuesView` (£ a year for the signed-in org) | none |
| `/apps/[id]` | directory, `lib/prices`, `lib/quotes`, `lib/reviews`, `lib/ui/facts` | none |

## 2. Where the data comes from

Server components read `lib/read/views.ts` (tenant transaction via `withOrg`, RLS on), which uses `lib/value/serve.ts` for served recommendations. The same data is exposed as JSON through `lib/api/contract.ts` under `app/api/orgs/[org]/{summary,statements/[kind],lines/[lineKey],apps,detected-apps,essentials,shortlist,settings,refresh,installs,quotes,reviews,ask,export,disconnect,subscription}`, plus `app/api/flags/[id]/feedback` and `app/api/report`.

## 3. Route map: current → brief

| Brief row | Current | Gap |
|---|---|---|
| Summary | `/app/[org]` | Data exists: value totals (`totals`, `totalsTrial`), flagged lines, KPIs, apps in bills. YTD "manual journals" now comes from `org_activity` / `account_activity`. New look only. |
| Stack map | `/app/[org]/map` | Data exists (`stackMapView`: areas → jobs, apps). New look only. |
| Ask | `/app/[org]/ask` | Exists; written answer gated on `askAi`. |
| Statements P&L / BS / CF | `/statements/[kind]` | Exists. |
| Statements **KPIs** tab | none | **No route.** KPI lines are trend lines (`statementKind "trend"`), shown on the summary today. Add `kpi` as a fourth kind backed by the trend lines. |
| Line expansion | `/lines/[lineKey]` (separate page) | Brief: the statement with the row expanded, deep link kept. Data exists. |
| Priority tabs | balanced / cost / speed / support | **"Best fit" missing**: add it as plain match order. Sorting is already on the server. |
| Is this right? (5) | `yes`, `already_use_app`, `no_app_needed`, `numbers_wrong`, `not_now` | Maps 1:1 to the brief's Yes/have/need/wrong/later. `not_now` snooze length to check against "90 days". |
| Quote panel | `quote-form` on the line page | Exists; records only (no email provider), as the brief says. |
| App directory + `AppPanel` | `/apps`, `/apps/[id]` | Exists as pages; the drawer is new. Contract, security and support facts are partly in `lib/ui/facts`; "mapping tags" (FD reviewed / FD corrected / Researched / Draft entry) need a source (see §5). |
| After install | `/after` | Exists (`checkins`: day 7 / 30 / 90 / renewal). |
| Reviews | `/reviews` | Exists (proof of use ≥ 2 months). |
| Settings | `/settings` | Exists. Value engine's "planning to hire in finance" checkbox isn't in the brief's list: keep it. |
| Pricing | none | **No `/pricing` route.** Prices are OPEN per CLAUDE.md §4 (`catalog/plans.yaml`, test mode). Copy the prototype table only with the owner's prices. |
| Shell | `layout.tsx` | Exists; new look. The org menu shows the real plan, not a switch. |

**In the live app but not in the brief** (keep as they are unless told otherwise): `/app/[org]/billing` (Stripe), `/practice/**` (firm plan), `/p/[token]` (client proposal), `/demo`, `/connect`, `/admin/**`, legal pages.

## 4. Decisions needed (where the brief and the code disagree)

1. **Visual system.** CLAUDE.md §1 (owner restyle 22 Nov) says: Inter, primary `#1D4ED8`, colours only in `app/tokens.css` (a test enforces this), and "no gradients, emoji or icon-per-heading". The brief says: Schibsted Grotesk, Xero blue `#0078C8`, gradients, a particle field and aurora. Proposal: the brief wins. I'd update CLAUDE.md §1 and keep the rule that every colour lives in `app/tokens.css`, so the token test still passes.
2. **API field names.** The brief's contract renames our fields:
   - `hoursSavedPerMonth` (ours: `hoursSavedMonth`), `grossPerYear` (`grossValueYear`), `netPerYear` (`netValueYear`).
   - `factorLevels` as a tuple (ours: a `factors` object).
   - `LineStatus 'look'|'fine'|'chk'|'cov'` (ours: `flagged|covered|fine|marked_fine|queued|snoozed`).
   - The locked shape `{locked, flaggedCount, extraNetPerYear}` (ours: `{kind, label, locked, lines, netMoreYear, sample}`).

   Proposal: keep the API as it is (the mocks, contract tests and front-end mock mode depend on it) and map it in the UI layer. Renaming means a version bump of the contract. Your call.
3. **Endpoint paths.** The brief's paths differ from what exists:
   - feedback: `PUT …/lines/[lineId]/feedback` (ours: `POST /api/flags/[id]/feedback`)
   - reviews: `POST /api/reviews` (ours: `/api/orgs/[org]/reviews`)
   - problems: `POST /api/problems` (ours: `/api/report`)

   Proposal: keep ours (they're tested, rate-limited and Origin-checked).
4. **PR target.** The brief says to open the PR to `main`. `main` (prod, c1dd2e9) doesn't yet have the security build (on `dev`) or the value engine (on `value-engine`, not merged). A PR to `main` from `app-ui` would carry all three. Proposal: PR `app-ui` → `dev` after `value-engine` is merged into `dev`, or stack it on `value-engine`.
5. **`VALUE-ENGINE-BUILD.md` isn't in the repo.** The value engine was built from the brief pasted in chat; its decisions are in `docs/value-engine/`. Save the file to the repo if it differs from what was pasted.

## 5. In the artifact with no data source yet

- **Mapping tags** on apps (FD reviewed / FD corrected / Researched / Draft entry). The app database (`data/xero-apps/matches.json`) has match review states; I need to confirm those four map to them.
- **`BillApp.job` and `note`.** Detected apps have the app, months and evidence; the "job" can come from the stack-map area. There's no free-text note.
- **Line `fsLineItems`, `areas` and `refLineId`.** Areas come from the map build; the other two have no source.
- **"Fastest live".** Days-to-live isn't published for most apps. The brief already asks for a stand-in note.
- **App logos** (`logos-*.json` in the artifact). The live app has none. Logos need a source and a licence check before they ship.
- **Seeded prototype data** (the A2X install, the ApprovalMax bill, lines 412 and 825 "being checked") comes from the DB once ported, as the brief says.

## 6. Checks the brief asks for

- **Bundle grep:** already in place (`pnpm privacy:bundle`, in CI).
- **Locked statements:** trial locking on the server is already in place and tested (`tests/value-engine.test.ts`).
- **Playwright at 1440 and 390 px:** this needs a dev server and a browser. The laptop has had 1–1.4 GB free, below the 2 GB rule, so these runs need more free RAM or to run in CI.
