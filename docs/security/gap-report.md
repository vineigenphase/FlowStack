# Security gap report (SECURITY-BUILD.md Phase 0)

Written 10 Dec 2026 against `engine-v2` (= origin/dev; prod `main` is c1dd2e9). Read-only audit: no code changed.
Key: ✅ in place · 🟡 partial · ❌ missing · 👤 owner action

## Headline findings (fix first)

| # | Finding | Severity | Where |
|---|---|---|---|
| F1 | **Open redirect after sign-in, live in prod.** `safeNext` blocks `//` and `/\` but not a tab or newline: `/\t/evil.com` and `/\n/evil.com` pass, and `new URL()` strips the control character, giving `https://evil.com/`. Exploit: `/api/auth/xero/start?confirm=1&next=/%09/evil.com` → real Xero sign-in → 302 to the attacker. Verified by running the real function. | **High** (phishing with our domain plus Xero's login) | `lib/ui/signin.ts:9`, used in `api/auth/xero/start` + callback |
| F2 | **User identity is keyed on email, not `xero_userid`/`sub`.** The callback upserts `users` `ON CONFLICT (email)`, so a different Xero identity that shows the same email becomes the existing user, with their orgs and admin flag. | High | `lib/auth/connect.ts` (users upsert), `db/schema.ts:37` |
| F3 | **Admin is `is_admin` OR `ADMIN_EMAILS`, not both.** And `users.is_admin` is itself set from the email at every sign-in. | Medium | `lib/auth/session.ts` `requireAdmin`, `lib/auth/connect.ts` |
| F4 | **Org data is NOT deleted after disconnect.** Tokens are wiped at once (✅), but nothing in the nightly cron or elsewhere deletes a revoked org's statements, lines, flags or supplier spend. SECURITY-BUILD lists this as "exists"; it doesn't. | Medium (GDPR / Xero retention) | `lib/auth/connect.ts` `disconnectOrg`, `api/cron/nightly` |
| F5 | **`.env.local` still points at the production Neon branch** (`DATABASE_URL` and `DATABASE_URL_UNPOOLED` = `ep-bold…`), the cause of the 23 Nov incident. | Medium | 👤 laptop `.env.local` |
| F6 | `fs_oauth` isn't cleared on a failed callback (state mismatch or missing cookie returns before `destroy()`), and Xero's `?error=` text is echoed back as a 400 JSON body instead of a 302 to `/connect?error=`. | Low | `app/api/auth/xero/callback/route.ts` |

## Controls, one row each

### Phase 1: sign-in, sessions, tokens

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| Auth code + PKCE S256, 32-byte verifier | ✅ | `lib/xero/oauth.ts` `newPkce` | S1, A07 |
| `state`, 16+ random bytes | ✅ | `newPkce` (16 B) | S6 CSRF |
| State compared in constant time | ❌ | `state !== oauth.state` (plain compare) | A07 |
| OIDC `nonce` | ❌ | not sent, not checked | A07 |
| Scopes only from `XERO_SCOPES`, non-`.read` refused | ✅ | `lib/env.ts` `xeroScopes()` throws | S1 |
| Test that fails on a non-read scope anywhere in the repo | ❌ | runtime guard only | S1 |
| `redirect_uri` from env only | ✅ | `authorizeUrl`, `exchangeCode` | S6 |
| `/start` answers 302, never HTML | ✅ | GET → `NextResponse.redirect` (POST not offered) | S2 |
| `fs_oauth` single-use on every path | 🟡 | destroyed only on the success path (F6) | A07 |
| `?error=` handled with an allowlist → 302 | ❌ | 400 JSON echoing Xero's text (F6) | S2, A05 |
| Code exchange with Basic auth + `code_verifier` | ✅ | `tokenCall` | S1 |
| 10 s timeout on Xero identity calls | ❌ | `fetch` without `AbortSignal.timeout` | A05 |
| Token error body kept out of logs | 🟡 | error message keeps 120 chars of Xero's body (no tokens in error bodies, but it's free text) | S1 |
| `id_token`: `iss`, `aud`, signature via JWKS | ✅ | `verifyIdToken` (`jose`, `createRemoteJWKSet`, which refetches on unknown `kid`) | S1 |
| `id_token`: `exp`/`nbf` | 🟡 | `jose` checks them by default, with no clock tolerance set (needs 60 s) | S1 |
| `id_token`: `nonce`, `azp`, require `xero_userid` | ❌ | `xero_userid` optional in `IdClaims`; no `azp` check | S1 |
| Identity key = `xero_userid`/`sub` | ❌ | email (F2) | A07 |
| Only tenants from `/connections` upserted | ✅ | `completeConnect` | S1 |
| `authEventId` recorded | ❌ | not stored | S8 |
| Session rotated at sign-in (fixation) | ❌ | callback writes into the existing `fs_session` (a guest session becomes a user session in place) | A07 |
| Validated post-login destination | 🟡 | `safeNext` exists but is bypassable (F1); `/admin*` only for admins ✅ | S6, A01 |
| Callback never returns HTML | ✅ | redirects or `handle()` JSON | S2 |
| `auth.sign_in` audit event (success/fail) | ❌ | no audit row for sign-in | S8 |
| Cookie `HttpOnly`, `SameSite=Lax` | ✅ | `lib/auth/session.ts` | S6 |
| Cookie `Secure` explicitly, `__Host-` prefix | 🟡 | `secure: NODE_ENV==="production"`; no `__Host-` | S6 |
| Session lifetime | ❌ | iron-session default 14 days; guest 24 h enforced by `guestUntil` only | A07 |
| Idle timeout and sliding `lastSeenAt` | ❌ | none | A07 |
| Server-side `sessions` table, revocation, "sign out everywhere" | ❌ | stateless cookie only | A07 |
| Sign-out: POST, Origin check, revoke, 302 | 🟡 | POST ✅, clears cookie ✅; no Origin check, returns JSON | S6 |
| Admin re-auth (12 h / 30 min idle) | ❌ | none | A07 |
| Admin = `ADMIN_EMAILS` AND `users.is_admin` | ❌ | OR (F3) | A01 |
| Tokens sealed (secretbox, 256-bit key) | ✅ | `lib/crypto.ts` | S1, S7 |
| `key_version` + `TOKEN_ENC_KEYS` + `keys:rotate` | ❌ | single `TOKEN_ENC_KEY` | S1 |
| Tokens never sent to browser / URL / logs | 🟡 | true by inspection, Pino redacts; no test scans responses | S1 |
| Refresh single-flight advisory lock | ✅ | `lib/xero/tokens.ts` | S1 |
| `invalid_grant` → connection `error` + reconnect banner | ❌ | any failure only sets `lastError`; status stays `active` | S1 |
| Disconnect: DELETE connection + revoke refresh token + wipe tokens | ✅ | `disconnectOrg` (revokes when no sibling shares the grant) | S1 |
| Data deletion within 24 h of disconnect | ❌ | F4 | GDPR |
| Magic-link / email-only sign-in | ✅ none | no magic-link code; practice join links require sign-in (`api/join/[token]`) | S3 |
| Dev login only with fixtures, outside production | ✅ | `api/dev/login` (its own `next` check has the same tab bug, dev only) | A05 |

### Phase 2: web hardening

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| HSTS | ❌ | no headers configured (Vercel adds none by default) | S2 |
| CSP (nonce, report-only first) | ❌ | none; `app/layout.tsx` has an inline theme script that will need the nonce | A03 |
| nosniff, Referrer-Policy, Permissions-Policy, COOP, XFO | ❌ | none | S5 |
| `poweredByHeader: false` | ❌ | `next.config.ts` | S5 |
| Digest preview iframe sandboxed, no scripts | ✅ | `admin/digest/[org]` `sandbox=""` | A03 |
| Origin check on POST/PUT/PATCH/DELETE | ❌ | none; relies on SameSite=Lax | S6 CSRF |
| No state change on GET | 🟡 | `GET /api/join/[token]` joins a practice; `GET /demo` writes a guest session (low risk) | S6 |
| Zod on bodies | 🟡 | `body(req, schema)` on most writes; no `.strict()` anywhere; route params checked by regex in guards | A03 |
| Drizzle only, no `sql.raw` | ✅ | 0 `sql.raw`; 7 `sql\`` uses, all parameterised (`client.ts`, `tokens.ts`, `access`, `queue`) | A03 |
| `dangerouslySetInnerHTML` only on allowlist | 🟡 | one use: static `THEME_SCRIPT` in `app/layout.tsx`; no test enforcing it | A03 |
| No XML parsing | ✅ | none | A03 |
| SSRF: crawler limited to allowlisted vendor domains | ✅ | `lib/crawl` reads `apps.yaml`; no user URLs fetched | A10 |
| Rate limits (auth, waitlist, report, feedback, refresh, dev) | ❌ | none (Xero call limiter exists for outbound only) | A04 |
| Waitlist honeypot | ❌ | to check in Phase 2 | A04 |
| One guard helper per kind | ✅ | `requireUser/OrgMember/OrgReader/Admin/FirmMember/DevTools`, `requireOwner` (billing), `requireCron` | A01 |
| Route-guard test | ❌ | none | A01 |
| IDOR tests | 🟡 | membership checks exist; some per-route tests, no systematic suite | A01 |
| Admin routes 404 to non-admins | 🟡 | `/api/dev/*` 404; `requireAdmin` throws 403 | A01 |
| Cron Bearer, constant-time | ✅ | `lib/cron.ts` `timingSafeEqual` | A07 |
| Stripe webhook signature on raw body | ✅ | `api/stripe/webhook` → `handleWebhook(text, sig)` | A08 |
| Hosting: Vercel serverless (lhr1) + Neon, not shared | ✅ | `vercel.json` regions `lhr1`; record in evidence pack | S5 |
| Neon `sslmode=require` | ✅ local / 👤 Vercel | `.env.local` URLs have it; no test | S2 |
| `security:check` (bundle secret scan etc.) | ❌ | `pnpm deploy:check` covers env only | S5 |
| `/api/health` | 🟡 | public, shows config booleans (not values); acceptable, note it | A05 |
| `/api/mock/*` off in prod | ✅ | `NODE_ENV!=="production"` or explicit mock mode | A05 |

### Phase 3: data protection

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| Storage encrypted at rest | ✅ 👤 | Neon (AES-256): cite in evidence pack | S7 |
| App-level encryption of tokens | ✅ | secretbox | S7 |
| Data inventory doc | ❌ | none | GDPR |
| Retention: guests 24 h | ✅ | `purgeGuests` nightly | GDPR |
| Retention: disconnected orgs 24 h | ❌ | F4 | GDPR |
| Retention: supplier spend 24 m, sessions, queue 24 m, audit 13 m | ❌ | no jobs (statements are pruned to recent runs in `refresh.ts`) | GDPR, S8 |
| Backups / PITR documented | ❌ 👤 | | S7 |
| `scripts/guard-env.ts` (refuse remote DB without double opt-in) | 🟡 | `migrate.ts` was fixed after 23 Nov; other scripts (`appdb/load.ts`, `scenarios/offline.ts`, `deploy-check.ts`) unguarded | Ops |
| Prod URLs not in `.env.local` | ❌ 👤 | F5 | Ops |
| `.env*` ignored | ✅ | `.gitignore` `.env*`, `!.env.example` | S1 |
| gitleaks | ❌ | | S1 |
| LLM: features only, ZDR | 🟡 | `LLM_ENABLED` off; ZDR to record | S4 |

### Phase 4: supply chain

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| CI lint/test/eval | ✅ | `.github/workflows/ci.yml` | |
| `--frozen-lockfile` | ✅ | ci.yml, vercel.json | A08 |
| Actions pinned to SHAs | ❌ | `@v4` tags | A08 |
| `pnpm audit`, CodeQL/Semgrep, gitleaks, Dependabot, SBOM | ❌ | | A06 |
| Licence check + `third-party-licences.md` + NOTICE | ❌ | | Legal |
| Data sources doc | 🟡 | `docs/appdb-import-report.md` exists; no terms basis | Legal |

### Phase 5: logging and monitoring

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| `audit_log` table | 🟡 | `actor, action, target jsonb, at` only; written in 7 modules (access, firms, settings, queue enqueue/resolve, quotes, reviews) | S8 |
| Audit fields: outcome, reason, request id, IP hash, UA family, source, org | ❌ | no IP handling anywhere | S8 |
| Auth / connect / disconnect / billing / export events | ❌ | none of these write audit rows | S8 |
| Append-only (INSERT-only role) + hash chain + `audit:verify` | ❌ | written over the owner connection, which can UPDATE/DELETE | S8 |
| Pino redaction | 🟡 | tokens + report payloads; add `code, state, nonce, client_secret, cookie` | S1 |
| Sentry no PII, scrubber, no bodies | ✅ | `instrumentation.ts` (`dataCollection` all off, `beforeSend`) | S1 |
| Alerts | ❌ 👤 | no log drain | S10 |
| Incident runbook + `incident:*` scripts | ❌ | | S10 |

### Phase 6–7: privacy and certification

| Control | State | Evidence / gap | Covers |
|---|---|---|---|
| `/privacy`, `/terms` pages | ❌ | no routes | S4 |
| Sub-processors list | ❌ | | S4 |
| Data location UK/EU | ✅ 👤 | Neon `eu-west-2` (London), Vercel `lhr1`; record it. Check where Sentry and Stripe data sits | S9 |
| Download / delete my data | ❌ | | GDPR |
| DPA template, ICO number | ❌ 👤 | | GDPR |
| Official Xero buttons per brand guidelines | ❌ | current buttons are our own styling | Cert |
| Connection UX (org shown, in-app disconnect, 401 banner) | 🟡 | disconnect + org name ✅; no banner tied to `invalid_grant` | Cert |
| `AppError` + request id on errors | ✅ | `lib/api.ts` `handle()` | Cert |
| Scope justification, assessment answers, cert evidence | ❌ | | Cert |
| ZAP baseline | ❌ | | Cert |

## Routes inventory

Auth key: **public** · **user** (`requireUser`) · **member** (`requireOrgMember`, which also admits the firm and admins) · **reader** (`requireOrgReader`, which also admits demo guests) · **firm** (`requireFirmMember`) · **owner** (billing `requireOwner`) · **admin** (`requireAdmin`) · **devtools** (`requireDevTools`: admin + `DEV_TOOLS`) · **cron** · **stripe-sig** · **token** (unguessable link)

**Pages**
| Route | Auth |
|---|---|
| `/`, `/apps`, `/apps/[id]`, `/connect`, `/connect/limit` | public |
| `/connect/progress` | reader |
| `/app/[org]`, `/after`, `/lines/[lineKey]`, `/map`, `/reviews`, `/statements/[kind]` | reader |
| `/app/[org]/ask`, `/billing`, `/settings` | member (guests are redirected) |
| `/practice` | user |
| `/practice/[firm]`, `/clients/[org]`, `/digest`, `/playbooks` | firm |
| `/p/[token]` | token |
| `/demo` (GET route) | public, `DEMO_ENABLED`; writes a guest session |
| `/admin`, `/admin/debug/[org]`, `/digest/[org]`, `/engine-v2`, `/queue`, `/scenarios`, `/testers` | admin (403, should be 404) |
| `/admin/links` | admin + `DEV_TOOLS` |

**API**
| Route | Methods | Auth |
|---|---|---|
| `/api/auth/xero/start` | GET | public (rate limit missing) |
| `/api/auth/xero/callback` | GET | public + `fs_oauth` state |
| `/api/auth/logout` | POST | session (no Origin check) |
| `/api/dev/login` | GET | dev only (404 in prod / live mode) |
| `/api/health` | GET | public |
| `/api/apps`, `/api/apps/[id]`, `/api/billing/plans` | GET | public |
| `/api/waitlist` | POST | public (no rate limit / honeypot) |
| `/api/p/[token]` | POST | token |
| `/api/join/[token]` | GET | user (state change on GET) |
| `/api/report` | POST | user or demo guest |
| `/api/me`, `/api/me/orgs`, `/api/me/active-org` | GET/PUT/PATCH, GET, POST | user |
| `/api/firms` | GET, POST | user |
| `/api/firms/[firm]/*` (ask, clients, clients/[org], invites, playbooks, proposals, proposals/[id]) | GET/POST/PUT/PATCH/DELETE | firm |
| `/api/billing/checkout`, `/api/billing/portal` | POST | owner |
| `/api/orgs/[org]/summary`, `lines/[lineKey]`, `statements/[kind]`, `detected-apps`, `refresh/[runId]` | GET | reader |
| `/api/orgs/[org]/essentials`, `settings`, `shortlist` | GET | reader |
| ↳ same routes | PUT/PATCH/POST/DELETE | member (shortlist: guest writes go to `guest_actions`) |
| `/api/orgs/[org]/refresh`, `disconnect` (owner role), `ask`, `quotes`, `installs`, `installs/[id]`, `reviews`, `reviews/[id]`, `reviews/[id]/followup`, `apps/[appId]/status`, `detected-apps/declare`, `detected-apps/[appId]/answer`, `subscription` | various | member |
| `/api/flags/[id]/feedback` | POST, DELETE | member or guest (guest → `guest_actions`) |
| `/api/admin/crawl`, `fp-report`, `queue`, `queue/[id]/resolve`, `quotes/[id]/replies`, `reviews/[id]/reply`, `testers` | GET/POST | admin |
| `/api/admin/queue/summary` | GET | devtools |
| `/api/dev/engine/[org]/[lineKey]`, `/api/dev/appdb/[appId]` | GET | devtools (404 otherwise) |
| `/api/cron/nightly`, `/api/cron/monthly` | GET | cron Bearer |
| `/api/stripe/webhook` | POST | stripe-sig |
| `/api/mock/[...path]` | all | off in production |

No server actions (`"use server"`) exist, so the Origin check only has to cover route handlers.

## Cookies

| Name | Set by | Attributes | Contents |
|---|---|---|---|
| `fs_session` | iron-session (`lib/auth/session.ts`) | HttpOnly; SameSite=Lax; Path=/; Secure only if `NODE_ENV=production`; Max-Age 14 d (library default) | sealed `userId, email, isAdmin, activeOrgId` + guest `guestId, guestOrgId, guestUntil` |
| `fs_oauth` | iron-session | same flags; TTL 600 s | sealed `verifier, state, invite, next` |

No other cookies (no analytics; Stripe's cookies live on its own hosted pages).

## Environment secrets and where they're read

All go through `lib/env.ts` (Zod) unless noted.

| Secret | Read in |
|---|---|
| `TOKEN_ENC_KEY` | `lib/crypto.ts`; presence only in `api/health` |
| `SESSION_SECRET` | `lib/auth/session.ts`; presence only in `api/health` |
| `XERO_CLIENT_ID` / `XERO_CLIENT_SECRET` | `lib/xero/oauth.ts`, `api/auth/xero/start`, `lib/ui/signin.ts`; presence in `api/health` |
| `CRON_SECRET` | `lib/cron.ts` |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | `lib/billing/index.ts` |
| `ANTHROPIC_API_KEY` | `lib/llm/ask.ts` |
| `TAVILY_API_KEY` | `lib/crawl/fetch.ts` |
| `COMPANIES_HOUSE_API_KEY` | `lib/vendors/companies-house.ts` |
| `DATABASE_URL`, `DATABASE_ADMIN_URL` | `lib/db/client.ts`, scripts (`migrate`, `appdb/load`, `scenarios/offline`, `deploy-check`), `lib/scenarios/run.ts` |
| `DATABASE_URL_UNPOOLED` | `process.env` directly in `scripts/migrate.ts`, `scripts/scenarios/offline.ts` |
| `SENTRY_DSN` | `process.env` directly in `instrumentation.ts` |
| `ADMIN_EMAILS` (sensitive, not secret) | `lib/auth/session.ts`, `lib/auth/connect.ts`, `lib/access`, `api/dev/login`, `scripts/deploy-check.ts` |

## Corrections to SECURITY-BUILD.md's "already in place"

- "Delete disconnected orgs' data within 24 hours (exists)": **it doesn't** (F4).
- "Postgres RLS on tenant tables": true, but 36 files use the owner connection (`adminDb`), which bypasses RLS. RLS protects only the 26 `withOrg` paths, so the guard helpers are the real control and need the route-guard + IDOR tests.
- "Same-site `safeNext`": bypassable (F1).

## Questions for the owner before Phase 1

1. **Branch.** `engine-v2` has uncommitted Phase 4 work (scenarios). Should I commit that as-is, then cut `security` from it? Or cut `security` from `main` (c1dd2e9) and keep the two apart?
2. **F1 hotfix.** It's live in prod. Should I fix `safeNext` first, as a small separate commit you can merge to main straight away, ahead of the rest of Phase 1?
3. **F2 migration.** Switching identity to `xero_userid` means backfilling existing users. All current users came through Xero, so `xero_user_id` should be set; I'll check that on the preview branch only. OK?
4. The §1.3 / §1.4 / §2.4 decisions in Owner actions. Until you decide, I'll build with the proposed numbers, secretbox (meets S1), and Postgres-backed rate limits.
