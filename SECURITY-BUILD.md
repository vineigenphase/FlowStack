# SECURITY-BUILD.md: FlowStack security system (web app, OAuth 2.0 sign-in, Xero certification)

> For Claude Code, in the FlowStack repo. Written 10 Dec 2026 against `main` at c1dd2e9.
> **Reading order:** CLAUDE.md, NOTES.md, then this file. Log every decision and deviation in NOTES.md under "Security build log", and keep `docs/security/` (created here) as the evidence pack for Xero's security assessment.
>
> **Paste this into Claude Code:**
> *"Read CLAUDE.md, NOTES.md and SECURITY-BUILD.md. Do Phase 0 and show me docs/security/gap-report.md before changing anything. Then build Phases 1–7 in order, committing per numbered item with lint, tests (two batches, --maxWorkers=2) and eval passing. Never run anything that writes to the production database. Don't merge to main."*

---

## 0. Why, and what we're aiming at

FlowStack holds read-only access to businesses' ledgers. To list on the Xero App Store we need **certification**, and from the Plus plan up an **annual security assessment** reviewed by Xero. The bar is Xero's *Security Standard for Xero API Consumers*, which is based on the DSPANZ standard. Every control below maps to one of its 10 sections (S1–S10), or to OWASP Top 10, or to UK GDPR.

**What Xero's standard requires** (developer.xero.com, read 10 Dec 2026):

| § | Requirement | Where we meet it |
|---|---|---|
| S1 | OAuth 2.0 only; tokens never exposed in the app or shared; refresh tokens encrypted and stored persistently; symmetric encryption (AES-128+ preferred); key kept separate from the app | Phase 1, Phase 3 |
| S2 | TLS 1.2+ with AES-256/SHA-256 ciphers; endpoints that receive tokens or sensitive data in URL parameters must not return HTML; use a 302 redirect | Phase 2 |
| S3 | Strong customer authentication: at least two-step authentication or single sign-on; Sign in with Xero strongly recommended | Phase 1 |
| S4 | Third-party access to customer data disclosed in policies and justified | Phase 6 |
| S5 | Server hardening (NIST SP 800-123 or vendor guidance) | Phase 2 |
| S6 | OWASP Top 10: CSRF, XSS, SQL and XML injection, broken auth, session and access control; validated redirects; session cookies Secure and HttpOnly | Phases 1, 2, 4 |
| S7 | Encryption at rest for sensitive data | Phase 3 |
| S8 | Audit logging of access and events (time, actor, event, success or failure, source); kept at least 1 year; immutable | Phase 5 |
| S9 | Data hosting risk-assessed; not in high-risk locations | Phase 6 |
| S10 | Threat monitoring; report anomalies to Xero | Phase 5 |

**Developer partner requirements:**
- Report any actual or possible breach exposing Xero data or tokens immediately to **api@xero.com**.
- No shared hosting.
- Privacy policy on the website.
- Access controls for staff.

**Already in place** (checked in the code; don't rebuild):
- Authorisation code + PKCE (S256) with `state`
- OIDC `id_token` verified with `jose` (issuer, audience) against Xero's JWKS
- iron-session cookies (HttpOnly, SameSite=Lax)
- A 10-minute OAuth cookie
- libsodium secretbox for tokens, with the key from `TOKEN_ENC_KEY`
- Postgres RLS on tenant tables and a non-owner app role
- A same-site `safeNext` for return paths
- Dev login allowed only with fixtures outside production
- An `audit_log` table
- Pino redaction
- Read-only scopes

**Gaps seen in the code:**
- No OIDC `nonce`
- No session lifetime set (iron-session's default is 14 days)
- No idle timeout
- No session rotation at sign-in
- No security headers or Content Security Policy
- No rate limiting on auth routes
- The session cookie is `Secure` only when `NODE_ENV=production` (fine on Vercel, but make it explicit)
- No Origin check on POST routes
- No log retention or immutability rule
- No dependency or licence scanning in CI
- No written incident process

**Rules for this build:**
- Extend what works; don't rewrite it.
- Read-only Xero scopes stay.
- Never log tokens, codes, `id_token`s, cookies or ledger values.
- Every control gets a test.
- Anything needing the owner (Vercel, Neon or Xero settings) goes in `docs/security/owner-actions.md` and isn't faked in code.

---

## Phase 0: gap report (no code changes)

Write `docs/security/gap-report.md`: a table with one row per control in this file, marked ✅ in place, 🟡 partial or ❌ missing, with file paths and the S§ or OWASP item it covers. Also include:
- the routes inventory (every `/app`, `/api`, `/admin` route), each with its auth requirement: public / user / org member / org reader / admin / cron secret / Stripe signature
- every cookie the app sets, with its attributes
- every environment secret, and where it's read

**Stop and show the owner.**

---

## Phase 1: sign-in (OAuth 2.0 + OIDC, done properly)

**Decision: Sign in with Xero is the only way to sign in.** Xero now requires MFA for every Xero user, and Xero's standard accepts single sign-on as strong authentication (S3). So we don't run passwords, and we don't do email-only sign-in.
- Any email magic link (CLAUDE.md §4 mentions one for advisors' team members) **is not built**. If code for one exists, remove it or put it behind a second factor. Practice invites stay as links that **require Xero sign-in** to accept.

### 1.1 Authorisation request (`lib/xero/oauth.ts`, `/api/auth/xero/start`)
- Keep: `response_type=code`, PKCE S256 (a 32-byte random verifier), `state` (16+ random bytes).
- **Add `nonce`** (16+ random bytes):
  - store it in the `fs_oauth` cookie next to `verifier` and `state`
  - send it as `nonce`
  - check `id_token.nonce` equals it
- **Scopes:** exactly `openid profile email offline_access` plus the read-only accounting scopes in `.env.example`.
  - A test fails if any scope without `.read` (other than those four) appears anywhere.
  - Callers can never pass a scope in; `XERO_SCOPES` is the only source.
- **`redirect_uri`** always comes from env. It must exactly match one registered in the Xero app; there is never a dynamic redirect URI.
- `/start` uses **GET or POST** and responds with a **302**, never HTML (S2).
- **Rate limit:** 10 a minute per IP (§2.4).

### 1.2 Callback (`/api/auth/xero/callback`)
1. Reject if the `fs_oauth` cookie is missing or expired, or if `state` doesn't match (constant-time compare with `crypto.timingSafeEqual`). Clear `fs_oauth` on **every** outcome, so the verifier, state and nonce are single-use.
2. Handle `?error=` from Xero (`access_denied` and others): 302 to `/connect?error=<code>`. Allowlist the codes and show none of Xero's free text.
3. Exchange the code once, with `client_secret` (HTTP Basic) **and** `code_verifier` (confidential client + PKCE). 10-second timeout. Never log the request or response body.
4. **Verify the `id_token`** (`jose.jwtVerify`):
   - `iss` = `https://identity.xero.com`
   - `aud` = our client id
   - signature against JWKS (cached, refetched on an unknown `kid`)
   - `exp`, `iat` and `nbf`, with 60 seconds of clock tolerance
   - `nonce`
   - `azp` if present = client id
   - Require `sub` and `xero_userid` (and `email` for admin checks).
   - The user's identity key is **`xero_userid`/`sub`**, not email. Email can change; treat it as an attribute.
5. `GET /connections`: upsert only tenants returned for this token; record `authEventId` from the token response if present.
6. **Session fixation:** destroy any existing `fs_session`, then create a new one. Never upgrade a guest or old session in place.
7. **302** to a validated destination: `safeNext`, same-site path only, never `//` or `\`, no scheme, decoded once; `/admin*` only for admins. Never send HTML.
8. Audit-log `auth.sign_in` (success or failure, reason code, IP hash, user-agent family). Never log the code or tokens.

### 1.3 Sessions (`lib/auth/session.ts`)
- **Cookie `fs_session`:**
  - `__Host-` prefix in production (`__Host-fs_session`: Secure, path `/`, no Domain)
  - `HttpOnly`, `Secure` **always** except on `http://localhost`
  - `SameSite=Lax`
- **Lifetimes** (PROPOSED, owner to confirm; Xero's standard sets no number):

  | Who | Idle timeout | Absolute limit |
  |---|---|---|
  | Members | 8 hours | 7 days |
  | Admins | 30 minutes | 12 hours |
  | Demo guests | – | 24 hours, as now |

  Store `issuedAt` and `lastSeenAt` in the session, check them on every request in `requireUser`, and **slide** `lastSeenAt` at most once a minute.
- **Server-side session record** (table `sessions`: id, user_id, created_at, last_seen_at, ip_hash, ua, revoked_at), so we can:
  - sign a user out everywhere
  - revoke on disconnect
  - show active sessions in Settings

  The cookie carries only the session id (sealed by iron-session). `requireUser` checks the record isn't revoked.
- **Sign-out:** a POST with an Origin check; revoke the record, clear the cookie, 302 to `/`. Add "Sign out everywhere" in Settings.
- **Admin re-authentication:** opening `/admin/*` with an admin session older than 12 hours, or idle over 30 minutes, sends the admin back through Xero (with `prompt=login` if Xero supports it; check Xero's OIDC docs and note it in NOTES).
- **Admin rights** come from `ADMIN_EMAILS` (live) **and** `users.is_admin`, both required. Matching the email alone isn't enough without a verified Xero identity.

### 1.4 Xero tokens (S1)
- Already sealed with secretbox (XSalsa20-Poly1305, 256-bit key). Record in NOTES and the evidence pack that this meets S1 ("symmetric, AES-128+ preferred"): it's an authenticated 256-bit cipher. If the owner wants the literal wording, switch to AES-256-GCM via Node `crypto` with the same `seal`/`open` interface, plus migration code that re-seals on next refresh. Owner decides.
- **Key versioning:**
  - store `key_version` next to each sealed token
  - `TOKEN_ENC_KEYS` holds `v1:<base64>,v2:<base64>`; the newest seals, any opens
  - `pnpm keys:rotate` re-seals all tokens with the newest key (refuses production without `--remote-confirmed`)
- The access token is never sent to the browser, never in a URL, never in logs or Sentry. Add a test scanning API responses for `eyJ` / `access_token` / `refresh_token`.
- **Refresh:** keep the single-flight Postgres advisory lock.
  - On `invalid_grant`: mark the connection `error`, revoke locally, show the reconnect banner.
  - Refresh tokens unused for 60 days expire at Xero, so the nightly refresh keeps active ones alive.
- **Disconnect:** call Xero `DELETE /connections/{id}` **and** `POST /connect/revocation` for the refresh token; delete the sealed tokens at once; queue data deletion within 24 hours (as now).
- If a token may have leaked, follow §5.4 (revoke all, email api@xero.com).

**Tests:**
- state mismatch, nonce mismatch, expired `id_token`, wrong `aud`/`iss`, replayed callback
- `fs_oauth` cleared on every path
- session rotates at sign-in
- idle and absolute expiry
- revoked session refused
- admin re-auth
- `next` open-redirect cases (`//evil.com`, `/\evil`, `https:`, `%2F%2F`)
- no token strings in any response or log line

---

## Phase 2: web app hardening

### 2.1 Security headers (`middleware.ts` or `next.config.ts headers()`)
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`. Preload only after the owner confirms the domain; until then, no `preload`.
- **Content-Security-Policy** with a per-request nonce (Next middleware). Start in `Content-Security-Policy-Report-Only` for one week on preview, then enforce:
  ```
  default-src 'self'; script-src 'self' 'nonce-{n}' 'strict-dynamic'; style-src 'self' 'nonce-{n}';
  img-src 'self' data: blob:; font-src 'self'; connect-src 'self' <sentry ingest> <posthog eu host if used>;
  frame-src https://js.stripe.com https://checkout.stripe.com; form-action 'self' https://login.xero.com https://checkout.stripe.com;
  frame-ancestors 'none'; base-uri 'none'; object-src 'none'; upgrade-insecure-requests
  ```
  Reports go to `/api/csp-report` (rate limited; logged without URLs' query strings).
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`, `Cross-Origin-Opener-Policy: same-origin`, `X-Frame-Options: DENY` (alongside `frame-ancestors`).
- Remove `X-Powered-By` (`poweredByHeader: false`).
- The digest preview iframe stays `sandbox` with no `allow-scripts`.

### 2.2 CSRF (S6)
- `SameSite=Lax` already blocks most cross-site POSTs. **Add an Origin/Referer check** on every state-changing method (POST, PUT, PATCH, DELETE) under `/api` and in server actions: the Origin must equal `APP_URL`'s origin, otherwise 403.
- Exempt only `/api/stripe/webhook` (signature-verified), `/api/cron/*` (Bearer `CRON_SECRET`, constant-time) and `/api/csp-report`.
- No state change on GET (a test walks the route list).

### 2.3 Input, output and injection (S6)
- **Zod** on every request body, query and route param (most exist; the gap report lists the missing ones). Unknown keys are rejected (`.strict()`).
- **SQL:** Drizzle query builder only. A test fails on `sql.raw(` or template `sql\`` with interpolated user input outside an allowlisted file.
- **XSS:**
  - no `dangerouslySetInnerHTML` except the escaped digest HTML (allowlisted)
  - React escaping everywhere else
  - user-supplied text (notes, reviews, problem reports) rendered as text
  - vendor descriptions from the app database are text too (they're third-party content)
- **XML:** none parsed. If any is added later, entity expansion must be off.
- **Redirects and forwards:** `safeNext` everywhere a return path is used, with tests (§1.2).
- **File and URL inputs:** the crawler only fetches allowlisted vendor domains from `apps.yaml`; no user-supplied URLs are fetched (SSRF).
- **Uploads:** none in 1.0.

### 2.4 Abuse controls
Rate limiting uses a token bucket in Postgres (or Upstash Redis if the owner adds it), keyed on IP hash plus user id:

| Route | Limit |
|---|---|
| auth start/callback | 10/min per IP |
| waitlist | 5/hour per IP |
| report-a-problem | 10/hour per user |
| feedback | 60/min per user |
| refresh | 6/hour per org (plus the existing Xero limits) |
| `/api/dev/*` | 60/min per admin |

Over the limit returns 429 with `Retry-After`, and it's logged.

**Bot protection on the public waitlist:** a honeypot field plus the rate limit. A CAPTCHA only if spam appears; the owner decides.

### 2.5 Access control (OWASP A01)
- One authorisation helper per kind (`requireUser`, `requireOrgMember`, `requireOrgReader`, `requireAdmin`); no inline checks.
- A **route-guard test** loads every route file and asserts it calls one of them, or is on the public allowlist.
- **IDOR tests:**
  - user A can't read or write user B's org by route, by server action, or by a forged `activeOrgId`
  - firm members only see their firm's clients
  - guests can't write
- Admin routes answer **404** to non-admins (not 403), as dev routes already do.

### 2.6 Hosting and server config (S5, developer partner rule)
- Vercel serverless (not shared hosting) plus Neon. Record why this meets "no shared hosting": isolated functions and a managed database with separate roles.
- TLS is terminated by Vercel. Check the domain's TLS settings in `docs/security/owner-actions.md` (TLS 1.2+ only; Vercel's defaults meet S2's cipher rule). Neon connections use `sslmode=require` (a test checks the URL in non-local envs).
- `pnpm doctor`-style check in CI (`pnpm security:check`):
  - no secrets in the client bundle (scan `.next/static` for `sk_`, `TOKEN_ENC`, `SESSION_SECRET`, `-----BEGIN`)
  - `NODE_ENV` production on deploy
  - `DEV_TOOLS` off unless set deliberately
  - dev login unreachable

---

## Phase 3: data protection

- **At rest (S7):**
  - Neon encrypts storage at rest (AES-256): record it, with a link, in the evidence pack
  - application-level encryption for Xero tokens (Phase 1.4)
  - also seal Stripe customer ids? No: they aren't secrets. Keep the list of encrypted columns in `docs/security/data-inventory.md`
- **Data inventory** (`docs/security/data-inventory.md`): every table and column holding personal or sensitive commercial data, with lawful basis, retention, who can read it, and whether it's encrypted. Already minimised by design: aggregated supplier spend, no raw transactions, no report payloads stored.
- **Retention jobs:**
  - delete disconnected orgs' data within 24 hours (exists; test it)
  - supplier spend 24 months
  - sessions 90 days after expiry
  - guest actions 24 hours (exists)
  - audit log at least 13 months (S8: minimum 1 year)
  - review queue items closed over 24 months
- **Backups:** Neon point-in-time restore. Record the window. A deleted org must not come back from a restore (document it in the incident runbook: re-run deletions after a restore).
- **Secrets:**
  - only in the Vercel and Neon secret stores
  - `.env.local` must **not** hold production URLs (the 23 Nov incident). Add `scripts/guard-env.ts`, run by every script that touches a database: it refuses a non-local `DATABASE_URL`/`DATABASE_URL_UNPOOLED`/`DATABASE_ADMIN_URL` unless `--remote-confirmed` and `FLOWSTACK_ALLOW_REMOTE=1` are both set
  - `.env*` stays in `.gitignore`; add `gitleaks` in CI
- **LLM** (when on): prompts carry features only (CLAUDE.md §2); no ledger rows; Anthropic API with zero data retention, recorded in the evidence pack.

---

## Phase 4: supply chain, code security and licences

- **CI jobs** (`.github/workflows/security.yml`, on every PR and nightly):
  - `pnpm audit --prod --audit-level=high`: fail on high or critical
  - **CodeQL** (JavaScript/TypeScript) or Semgrep with the OWASP ruleset
  - **gitleaks** for secrets
  - **Dependabot** (or Renovate) for npm and GitHub Actions, weekly
  - **Lockfile:** `pnpm install --frozen-lockfile`; GitHub Actions pinned to commit SHAs
  - **SBOM:** generate CycloneDX (`@cyclonedx/cyclonedx-npm` or `pnpm sbom` if available) as a build artifact. Xero and enterprise customers may ask for it.
- **Licence check** (`pnpm licences:check`, using `license-checker-rseidelsohn` or similar):
  - **Allowed:** MIT, ISC, BSD-2/3-Clause, Apache-2.0, 0BSD, CC0-1.0, Unlicense, BlueOak-1.0.0, Python-2.0
  - **Flag for owner review:** MPL-2.0, LGPL-*, CC-BY-*
  - **Block:** GPL-*, AGPL-*, SSPL, BUSL, Commons Clause, "UNKNOWN"
  - Write `docs/security/third-party-licences.md` (package, version, licence) and a `NOTICE` file for Apache-2.0 dependencies that need one.
- **Fonts and assets:** Inter and IBM Plex Mono are OFL-1.1 (allowed for fonts); record them. No unlicensed images or icons. Xero's logo and the "Sign in with Xero" button only as Xero's brand guidelines allow (Phase 7).
- **Data licences:** the app database uses Xero App Store content (owner confirmed use on 23 Nov) and vendor sites. Record the terms basis in `docs/security/data-sources.md`. Mayday stays reference-only (no scraping, CLAUDE.md §2).

---

## Phase 5: logging, monitoring and incident response (S8, S10)

### 5.1 Audit log (S8)
- **Events:**
  - sign-in success and failure
  - sign-out, session revoked, admin re-auth
  - Xero connect, disconnect and token-refresh failure
  - org settings changes
  - billing changes
  - admin actions (queue resolve, tester approve, invite codes, role changes)
  - data export and deletion
  - rate-limit hits on auth
  - CSP violations (sampled)
- **Fields:** `at`, actor (user id / admin / system / guest id), `org_id`, event, outcome, reason code, request id, IP hash (HMAC with a secret salt), user-agent family, source (route).
- **Immutable:** the app role gets `INSERT` only on `audit_log` (no UPDATE or DELETE), with an RLS policy to match. Each row stores `prev_hash` + `hash` (SHA-256 chain); `pnpm audit:verify` checks the chain.
- **Retention:** 13 months in Postgres, plus a monthly export to Vercel Blob or S3 with object lock (owner sets this up; listed in owner actions).
- **Admin view:** `/admin/audit` with filters (no PII beyond email for admins).

### 5.2 Application logs and errors
- Pino redaction stays. Add `code`, `state`, `nonce`, `id_token`, `client_secret` and `authorization` to the redaction list.
- Sentry with `sendDefaultPii: false`, a `beforeSend` scrubber, and no request bodies.

### 5.3 Monitoring (S10)
**Alerts** (Sentry or log drain → email/Slack to the owner):
- 10+ failed sign-ins from one IP in 10 minutes
- any `invalid_grant` spike (5+ in an hour)
- 429s on auth
- CSP violations from our own scripts
- a new admin sign-in from a new country (based on IP)
- audit chain verify failure
- Xero 401s above normal
- any 5xx on auth routes

The daily summary goes to the dev rail's review box as a `security` queue item.

### 5.4 Incident response
`docs/security/incident-response.md` covers:
- severity levels
- who decides (Vinu, with Luke as backup)
- first-hour steps:
  1. contain: rotate secrets and keys, revoke tokens, `DEV_TOOLS` off
  2. preserve logs
  3. assess
- **Notify Xero immediately at api@xero.com** for any possible exposure of Xero data or tokens
- **Notify the ICO within 72 hours** of becoming aware of a personal-data breach that's likely to risk people's rights; tell affected businesses without undue delay if the risk is high
- message templates
- a post-incident review

**Scripts:**
- `pnpm incident:revoke-all`: revokes every Xero connection's refresh token and all sessions; asks for typed confirmation
- `pnpm incident:rotate`: new `SESSION_SECRET` (signs everyone out) and token key rotation

---

## Phase 6: privacy and disclosures (S4, S9, UK GDPR)

- **Pages** `/privacy` and `/terms` (content from the lawyer; Claude Code builds the pages and links, and marks placeholders clearly **DRAFT, NOT LEGAL ADVICE** until the owner supplies final text). Linked from `/connect`, the footer and the landing page.
- **Sub-processors list** (`/privacy#processors` and `docs/security/sub-processors.md`):

  | Sub-processor | Purpose |
  |---|---|
  | Vercel | hosting |
  | Neon | database |
  | Stripe | billing |
  | Sentry | errors |
  | Anthropic | only if LLM is on |
  | Email provider | when chosen |
  | Tavily | vendor-site crawl; no customer data |

  Each with purpose, data and region (S4 justification).
- **Data location (S9):**
  - Neon region and Vercel function region in **London (lhr1) or Frankfurt**: check the current settings and move if they're in the US (owner action, with a migration plan)
  - document transfers and safeguards (UK IDTA/addendum) for US sub-processors
- **Customer rights:**
  - Settings → "Download my data" (JSON of their org's FlowStack data: flags, feedback, settings; no Xero raw data, since we don't hold it)
  - "Delete my account and data" (revoke + delete within 24 hours, audit-logged)
- **Data processing agreement** template for customers (`docs/legal/dpa-template.md`, DRAFT for the lawyer).
- **ICO registration** number on the privacy page (owner action).

---

## Phase 7: Xero certification readiness

Check every item against Xero's current certification page when applying (requirements change; record the date checked).

1. **Developer Platform Terms and Commercial Terms** accepted for the app; plan tier recorded. Certification is needed for **Plus** (1,000 connections), and Plus and above go through Xero's **annual security assessment and recertification**. Move from Core to Plus when we near 50 connections.
2. **Certification areas** Xero lists:
   - connection (connect, disconnect, reconnect, token expiry)
   - branding and naming
   - scopes and use cases
   - error handling
   - data integrity and security

   The account and payment mapping and tax rate areas don't apply, because we're read-only. Write `docs/security/xero-certification.md` with evidence per area: screenshots, test names and this file's controls.
3. **Branding:**
   - official **"Sign in with Xero"** and **"Connect to Xero"** buttons exactly per Xero's brand guidelines (download their assets; no recolouring)
   - product name doesn't imply Xero ownership
   - "Xero" used only as permitted
   - record the guideline version
4. **Connection UX:**
   - shows which Xero org is connected
   - lets the user disconnect in-app
   - handles a disconnect made in Xero (401 → reconnect banner)
   - handles a token unused for 60 days
   - handles Xero's rate limits (exists)
5. **Error handling:** every Xero error mapped to a plain message and a request id (exists, via `AppError`); show the evidence list.
6. **Scopes justification:** a table of each scope → the feature that needs it (read-only only).
7. **Security assessment answers:** `docs/security/xero-assessment-answers.md` answers S1–S10 with links to the controls, tests and evidence above, ready to paste into Xero's questionnaire.
8. **Webhooks** (if added later): verify `x-xero-signature` HMAC-SHA256 with the webhook key, constant-time, respond within 5 seconds, and handle the intent-to-receive check.
9. **Pen test:** before applying, run OWASP ZAP baseline against preview in CI (passive). Book an external pen test before the 1,000-connection advanced assessment (owner action and budget).

---

## Owner actions (put in `docs/security/owner-actions.md`; Claude Code can't do these)

- Vercel:
  - confirm TLS settings
  - set the function region to London/Frankfurt
  - add Xero keys and the preview redirect URI to Preview
  - set `TOKEN_ENC_KEYS`, `IP_HASH_SALT`, `SESSION_SECRET` (new)
  - enable log drains
- Neon: region, `sslmode=require`, PITR window, separate preview branch credentials; remove production URLs from the laptop's `.env.local`.
- Xero developer portal: exact redirect URIs only; review scopes; note the app's plan.
- GitHub: enable Dependabot, CodeQL and secret scanning; branch protection on `main` (PR + passing checks).
- Legal: privacy policy, terms, DPA, ICO registration; the lawyer confirms the sub-processor wording.
- Decide:
  1. session lifetimes (§1.3)
  2. secretbox vs AES-256-GCM wording (§1.4)
  3. Upstash vs Postgres for rate limits
  4. external pen test timing

## New env vars
```
TOKEN_ENC_KEYS=v1:<base64 32 bytes>        # replaces TOKEN_ENC_KEY (still read as v1 for migration)
IP_HASH_SALT=                              # HMAC salt for IP hashes in logs/audit
SESSION_IDLE_MIN=480
SESSION_ABS_HOURS=168
ADMIN_IDLE_MIN=30
ADMIN_ABS_HOURS=12
CSP_ENFORCE=false                          # true after a week of report-only
FLOWSTACK_ALLOW_REMOTE=0                   # scripts refuse remote DBs unless 1 + --remote-confirmed
```

## Done when
- [ ] Gap report reviewed; every row ✅ or an owner action with a date
- [ ] OAuth: nonce, single-use state/verifier, full `id_token` checks, session rotation, server-side sessions, idle and absolute timeouts, admin re-auth; all tested
- [ ] Headers and CSP enforced on preview, then production; Origin check on all writes; rate limits on
- [ ] Route-guard, IDOR, open-redirect and token-leak tests pass
- [ ] Audit log append-only with hash chain; 13-month retention; alerts wired
- [ ] CI: audit, CodeQL/Semgrep, gitleaks, licences, SBOM, ZAP baseline green
- [ ] `docs/security/` evidence pack complete, including Xero assessment answers and certification evidence
- [ ] Privacy and terms pages live (lawyer's text), sub-processors listed, data region confirmed
- [ ] Nothing merged to main; no script touched production
