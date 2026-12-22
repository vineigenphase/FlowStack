# Xero certification readiness (evidence)

SECURITY-BUILD §7. Written 14 December 2026 from the code on branch `security`.

**Check every item against Xero's current certification checkpoints when applying.** On 14 December 2026, Xero's
certification, branding and security-standard pages couldn't be read by an automated fetch (they render in the browser
or answer "Not Authorized"), so the wording below follows SECURITY-BUILD, not Xero's live text. The owner records the
date checked and the guideline versions in the table at the end.

## 1. Terms and plan (owner)

| Item | Status |
|---|---|
| Developer Platform Terms (in force 2 March 2026) accepted for the app | owner: confirm in the developer portal |
| Commercial terms and plan tier | owner: record the plan (Starter → Core now; Plus needs certification) |
| Move from Core to Plus | when we near 50 connections; Plus and above have Xero's annual security assessment and recertification |

## 2. Certification areas

Account and payment mapping and tax rates don't apply: FlowStack is read-only and never writes to Xero.

### 2.1 Connection

| Requirement | How FlowStack meets it | Evidence |
|---|---|---|
| Connect | "Connect to Xero" on `/connect` → `/api/auth/xero/start` (PKCE, state, nonce) → callback checks the `id_token` and creates a server-side session | `tests/identity.test.ts`, `tests/sessions.test.ts`, `tests/open-redirect.test.ts` |
| Show which Xero organisation is connected | the organisation's name is in the header of every page; Settings → Xero connection says "Connected to *name* in Xero, read-only" | `components/xero-connection.tsx` |
| Disconnect in-app | Settings → Xero connection → Disconnect (owners and admins). Revokes the connection and refresh token at Xero, deletes our tokens at once, deletes the data within 24 hours | `lib/auth/connect.ts` `disconnectOrg`, `tests/retention.test.ts`, `tests/audit-events.test.ts` |
| Disconnect made in Xero | the next Xero call gets 401 → one forced refresh → Xero answers `invalid_grant` → connection marked `error`, tokens deleted, every page shows "Xero is no longer connected … Reconnect Xero" | `lib/xero/client.ts` (401 retry), `lib/xero/tokens.ts` `deadGrant`, `lib/xero/connection-state.ts`, `tests/xero/tokens.test.ts`, `tests/xero-certification.test.ts` |
| Token unused for 60 days | Xero expires the refresh token; the next refresh gets `invalid_grant` and the same banner shows. Data is kept 30 days so a reconnect keeps the business's answers, then deleted | `lib/retention` `DELETE_AFTER_ERROR_MS`, `tests/retention.test.ts` |
| Reconnect | the banner and Settings link to sign-in again; the same tenant reattaches to the same business, cancelling any pending deletion | `tests/retention.test.ts` (reconnect keeps the business) |
| Token refresh | single-flight lock per grant, refresh token rotated on use, both tokens sealed at rest | `tests/xero/tokens.test.ts`, `tests/xero/token-keys.test.ts` |
| Rate limits | per-tenant token bucket, `Retry-After` honoured, retries with back-off on 429/5xx, stop (not wait) when the daily limit is used up; calls left today shown on the refresh | `lib/xero/rate-limit.ts`, `lib/xero/client.ts`, `tests/xero/client.test.ts` |

### 2.2 Branding and naming

| Requirement | How | Evidence |
|---|---|---|
| Official "Sign in with Xero" and "Connect to Xero" buttons, unchanged | every Xero button is `components/xero-button.tsx`, which shows Xero's artwork from `public/xero/sign-in-with-xero.svg` and `public/xero/connect-to-xero.svg` as supplied. **Owner: download the official assets from Xero's developer site into those paths** (until then a plain text button is shown) | `tests/xero-certification.test.ts` (no Xero button outside the component) |
| Product name doesn't imply Xero ownership | the product is "FlowStack"; Xero appears only as the system we connect to | `tests/xero-certification.test.ts` |
| "Xero" used only as permitted | descriptive use only ("connect your Xero", "read-only access to Xero"); no Xero logo outside the official buttons | review the landing page, `/connect`, `/privacy` before applying |
| Guideline version | owner: record below | |

### 2.3 Scopes and use cases

All read-only. `lib/env.ts` `xeroScopes()` refuses to start an authorisation with any scope that isn't read-only.

| Scope | Feature that needs it |
|---|---|
| `openid` | Sign in with Xero: identifies the person (OpenID Connect) |
| `profile` | the person's name on their account |
| `email` | the account's email (contact, admin check); the identity key is Xero's user id, not the email |
| `offline_access` | a refresh token, so nightly refreshes work without the person signed in |
| `accounting.settings.read` | `/Organisation` (name, currency, year end) and `/Accounts` (chart of accounts, mapped to statement lines) |
| `accounting.reports.profitandloss.read` | profit and loss, monthly: the statements and the flags |
| `accounting.reports.balancesheet.read` | balance sheet: statements, derived cash flow, trends (debtor and creditor days) |
| `accounting.reports.trialbalance.read` | trial balance: reconciles our statements to the ledger |
| `accounting.invoices.read` | bills (ACCPAY), totalled per supplier per month: detects the apps the business pays for. Value engine: bills and sales invoices counted per account for the last 12 months, and overdue sales invoices counted per customer (counts only, at most every 7 days) |
| `accounting.banktransactions.read` | spend money transactions, totalled per supplier per month: detects apps paid by card or direct debit. Value engine: unreconciled bank lines counted per account |
| `accounting.manualjournals.read` | `/ManualJournals` (value engine, from Dec 2026): how many manual journals hit each account in 12 months and whether they repeat monthly. Narrations are hashed in memory and never stored; only counts, dates, account codes and a 16-character hash of the normalised pattern are kept. `/ManualJournals/{id}/History` (who created it) only when `MJ_HISTORY=on`. We do **not** use `/Journals` (`accounting.journals.read` is restricted) |
| `accounting.contacts.read` | **not called today.** Requested per BACKEND.md for supplier details; supplier names already come with bills. Proposed: drop until a feature needs it (owner decision, Vercel `XERO_SCOPES`) |
| `accounting.reports.aged.read` | **not called today.** Requested per BACKEND.md for aged payables/receivables (2.0 KPIs). Proposed: drop until 2.0 (owner decision) |

`tests/xero-certification.test.ts` fails if a scope in `.env.example` has no row here.

### 2.4 Error handling

Every Xero failure is stored and shown as a plain sentence (`lib/xero/errors.ts`, applied by `lib/sync/error-text.ts`
to every sync run and step); Xero's raw response is never stored or shown. The run id is the reference for support;
API errors carry a request id (`lib/api.ts` `handle`).

| Xero says | The user sees |
|---|---|
| `invalid_grant` / 401 after refresh | Xero no longer lets FlowStack read this business … Reconnect Xero to carry on. |
| no connection | This business isn't connected to Xero. Connect Xero to refresh it. |
| 403 | Your Xero user can't see this report. Ask your Xero admin for the Standard or Adviser role, then refresh. |
| 404 | Xero couldn't find this organisation … Reconnect Xero to carry on. |
| 429, daily limit | Xero's daily limit for this business is used up. Try again tomorrow. |
| 429, minute/concurrent | Xero is limiting how fast we can read right now. Try again in a few minutes. |
| 5xx | Xero is having problems right now. Try again in a few minutes. |
| network or timeout | We couldn't reach Xero. Try again in a few minutes. |
| other 4xx | Xero didn't accept our request. We've been told and will look into it. |

Evidence: `tests/xero-certification.test.ts` (each mapping; raw response never stored), `tests/error-text.test.ts`,
`tests/route-states.test.ts`.

### 2.5 Data integrity and security

- Read-only: no write scope can be requested (`lib/env.ts`, `tests/scopes.test.ts`).
- Statements reconcile to the trial balance; a cash flow that doesn't reconcile is queued for review, not shown as fact (`tests/pipeline.test.ts`, `tests/cashflow-live-shape.test.ts`).
- Incremental sync with `If-Modified-Since`; egress metered per call.
- Security controls: `docs/security/xero-assessment-answers.md` (S1–S10).

## 3. Webhooks

None today. If added: verify `x-xero-signature` (HMAC-SHA256 of the raw body with the webhook key, constant-time
compare), answer within 5 seconds (queue the work), and pass the intent-to-receive check (401 on a bad signature,
200 on a good one).

## 4. Pen testing

- **OWASP ZAP baseline** (passive): `.github/workflows/zap.yml` scans each successful Vercel Preview deployment, or a
  URL given by hand. Report-only until the first report is triaged (accepted findings go in `.zap/rules.tsv` with a
  reason), then it fails the run. Owner: add the `VERCEL_AUTOMATION_BYPASS_SECRET` repository secret if previews are
  protected.
- **External pen test**: owner books one before the advanced (1,000-connection) assessment.

## 5. Checked against Xero's pages (owner fills in)

| Page | Version or last updated | Date checked | By |
|---|---|---|---|
| Certification checkpoints | | | |
| Branding guidelines (incl. button assets) | | | |
| Security Standard for Xero API Consumers | | | |
| Developer Platform Terms | 2 March 2026 | | |
