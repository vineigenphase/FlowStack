# Answers for Xero's security assessment (S1–S10)

SECURITY-BUILD §7.7. Draft answers to the *Security Standard for Xero API Consumers* self-assessment, ready to paste
into Xero's questionnaire. Each answer names the control and where to see it. Written 14 December 2026 from branch
`security`; re-check against Xero's current questionnaire wording when applying (the page couldn't be fetched
automatically on that date). Items marked **owner** need confirming from a dashboard before submitting.

## S1 Authentication with Xero and token storage

FlowStack uses OAuth 2.0 (authorisation code with PKCE) only. Access and refresh tokens never reach the browser, are
never logged, and are never shared. Refresh tokens are stored persistently in Postgres, encrypted with libsodium
secretbox (XSalsa20-Poly1305, 256-bit key, authenticated); this exceeds "symmetric, AES-128 or better". The key is
held in the hosting platform's secret store (`TOKEN_ENC_KEYS`), never in the database or repository, carries a
version, and can be rotated (`pnpm keys:rotate`). Refresh runs under a lock per grant and stores the rotated token.

Evidence: `lib/crypto.ts`, `lib/xero/tokens.ts`; `tests/xero/tokens.test.ts`, `tests/xero/token-keys.test.ts`,
`tests/no-personal-data.test.ts`, `tests/secrets-hygiene.test.ts`.

## S2 Encryption in transit

All traffic is HTTPS on Vercel (TLS 1.2 and 1.3, modern AEAD ciphers; **owner**: confirm in Vercel) with HSTS
(2 years, includeSubDomains). The database connection requires TLS (`sslmode=require`, checked at start-up and on
`/api/health`). The OAuth callback, the only endpoint that receives a code in its URL, never returns HTML: it answers
with a 302 redirect.

Evidence: `next.config.ts`, `lib/http/csp.ts`, `lib/db/tls.ts`; `tests/web-hardening.test.ts`,
`tests/open-redirect.test.ts`.

## S3 Customer authentication

Users sign in with Xero (OpenID Connect) only; there are no FlowStack passwords, so Xero's own multi-factor
authentication applies. The `id_token` is fully checked (signature, issuer, audience, expiry, nonce). Sessions are
held server-side, rotated at sign-in, expire after 8 hours idle and 7 days in all; "Sign out everywhere" ends every
session. Admin pages need a fresh sign-in after 30 minutes idle or 12 hours.

Evidence: `lib/auth/session.ts`, `lib/auth/sessions.ts`, `lib/xero/oauth.ts`; `tests/identity.test.ts`,
`tests/sessions.test.ts`, `tests/admin-sign-in.test.ts`.

## S4 Third-party access

Every third party that can reach customer data is listed with purpose, data and region on the privacy page
(`/privacy#processors`) and in `docs/security/sub-processors.md`. Xero data goes to our AI provider only if the
business turns Ask's AI on, and then only a summary (no amounts or transactions). Xero data is never sold, shared
with other apps, or used to train AI models.

Evidence: `lib/legal/processors.ts`, `app/privacy/page.tsx`, `docs/security/data-inventory.md`; `tests/legal.test.ts`.

## S5 Server hardening

No servers of our own: the app runs on Vercel serverless functions in London and the database on Neon (managed
Postgres, London); both providers patch and harden the platform. Our part: no `X-Powered-By`, strict security
headers and a nonce-based Content Security Policy, rate limits on sign-in and write routes, dependency audit,
static analysis (Semgrep), secret scanning (gitleaks), pinned CI actions, a licence policy and an SBOM on every change.

Evidence: `proxy.ts`, `next.config.ts`, `lib/http/rate-limit.ts`, `.github/workflows/security.yml`; `tests/web-hardening.test.ts`,
`tests/security-check.test.ts`, `tests/ci-pinning.test.ts`, `tests/licences.test.ts`.

## S6 OWASP Top 10

- Access control: every route calls a guard; each business's data is separated by Postgres row-level security;
  cross-business access is tested (`tests/route-guards.test.ts`, `tests/idor.test.ts`, `tests/rls.test.ts`).
- CSRF: SameSite cookies plus an Origin check on every write (`lib/http/origin.ts`).
- XSS: React escaping, nonce CSP, no `dangerouslySetInnerHTML` except the static theme script (tested).
- Injection: Drizzle with bound parameters; no `sql.raw`; no XML parser (tested).
- Redirects validated (`tests/open-redirect.test.ts`). Session cookies `Secure`, `HttpOnly`, `__Host-` prefixed.
- Passive OWASP ZAP baseline against each preview deployment (`.github/workflows/zap.yml`).

## S7 Encryption at rest

Xero tokens are encrypted by the application (S1). The whole database is encrypted at rest by Neon (AES-256) and
its backups likewise. We don't store individual transactions; IP addresses are stored only as a keyed hash.

Evidence: `docs/security/data-inventory.md`.

## S8 Audit logging

Security events (sign-in and failures, sessions, connects and disconnects, token failures, settings and consent
changes, admin actions, data export and deletion, billing events, alerts) are written to `audit_log` with time, actor,
event, outcome, source and request id. The log is append-only (updates and truncation refused by the database) and
hash-chained, verified nightly (`pnpm audit:verify`); rows are kept at least 13 months. **Owner**: monthly export to
object-locked storage.

Evidence: `db/migrations/0031_security_audit_chain.sql`, `lib/audit/`, `/admin/audit`; `tests/audit-chain.test.ts`,
`tests/audit-events.test.ts`.

## S9 Data hosting

Database: Neon, AWS eu-west-2 (London). Application: Vercel functions pinned to lhr1 (London). No data is hosted in a
high-risk location; transfers to US sub-processors are covered by the UK International Data Transfer Addendum or the
UK Extension to the EU-US Data Privacy Framework.

Evidence: `docs/security/sub-processors.md`, `vercel.json`; `tests/legal.test.ts`.

## S10 Threat monitoring

Alerts on repeated sign-in failures, token refresh failures (`invalid_grant` spikes), Xero 401s after refresh, rate
limiting on sign-in, server errors on sign-in routes, a new admin sign-in country, scripts from our own origin
blocked by CSP, and a broken audit chain. Alerts go to the logs and Sentry and into a daily security summary.
Incidents follow `docs/security/incident-response.md`, which includes telling Xero (api@xero.com) about anything
affecting Xero data or tokens.

Evidence: `lib/security/alerts.ts`, `lib/security/summary.ts`, `lib/security/incident.ts`; `tests/security-alerts.test.ts`,
`tests/incident.test.ts`.
