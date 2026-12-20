# Owner actions (SECURITY-BUILD.md). Claude Code can't do these

Started 10 Dec 2026; added to in each phase.

## Before merging `hotfix/open-redirect`
- [ ] Merge to main. Note: `tests/crawl.test.ts` "facts go stale" fails on main as well as on the hotfix (a fixed 2027-03-01 date that stopped working around 1 Dec). The fix is on `security`, not in the hotfix.

## Before merging `security` to main
- [ ] Migrations do not run on deploy. Prod is on 0025; the merged code needs 0026–0031 (sessions table, etc.), so sign-in breaks until they are applied. Run `pnpm db:migrate` against prod (`FLOWSTACK_ALLOW_REMOTE=1 … --remote-confirmed`) right as the merge deploys, then `pnpm audit:verify`.
- [ ] **Run this read-only query on prod** (migration 0026 adds a unique constraint):
  `select xero_user_id, count(*) from users where xero_user_id is not null group by 1 having count(*) > 1;`
  It must return 0 rows. Preview: 0 rows (checked 10 Dec 2026). **Prod: 0 rows (checked 20 Dec 2026, read-only).**
- [ ] Everyone is signed out once after the merge. The cookie is renamed to `__Host-fs_session` and old cookies have no session record.
- [ ] `users.is_admin` is no longer set at sign-in. Check that both admins already have `is_admin = true` in prod (they should, from earlier sign-ins), or grant it via `POST /api/admin/users/:id/admin`. **Checked 20 Dec 2026: prod has 2 users with `is_admin = true`.**
- [ ] Vercel (Production + Preview): set `TOKEN_ENC_KEYS=v1:<the current TOKEN_ENC_KEY>`. The old variable still works as v1, so this can wait. Also set `IP_HASH_SALT` (`openssl rand -base64 32`); without it no IP hash is stored.
- [ ] Optional: try `prompt=login` on preview with `XERO_PROMPT_LOGIN=true` (Xero doesn't advertise support), then decide whether to turn it on in prod.

## After merging `security` (Phase 2)
- [ ] Watch `csp violation` lines in Vercel logs for about a week (the CSP is report-only). When only expected noise remains (browser extensions), set `CSP_ENFORCE=true` in Production + Preview.
- [ ] Check `GET /api/health` shows `"db_tls": true` on production and preview. If false, add `?sslmode=require` to that environment's Neon URLs.
- [ ] Vercel → Domains: check the custom domain serves TLS 1.2+ only (Vercel's default). Once you're sure every subdomain is HTTPS-only, decide whether to add `preload` to HSTS (hard to undo: browsers cache the preload list for months).
- [ ] Waitlist spam: a honeypot plus 5/hour per IP for now. Add a CAPTCHA only if spam gets through (your call).
- [ ] `DEV_TOOLS` on production now fails `pnpm security:check` unless `DEV_TOOLS_DELIBERATE=1` is also set. If you keep dev tools on in production on purpose, set that too.
- [ ] The landing and catalogue pages are no longer statically cached (a nonce CSP needs each page rendered per request). Watch function usage on Vercel for the first week.

## After merging `security` (Phase 3)
- [ ] Migration 0030 (`xero_connections.disconnected_at`) runs with the merge. Old revoked or error rows use `updated_at` instead, so **any business already disconnected for over 24 h is deleted at the first nightly run after the merge.** Before merging, check what that would delete (read-only):
  `select o.id, o.name, x.status, x.updated_at from xero_connections x join orgs o on o.id = x.org_id where o.sample = false and x.status <> 'active';`
  **Checked 20 Dec 2026: prod returns 0 rows, so the first nightly run deletes nothing.** Prod has migrations 0000–0025 (26 applied); preview has 0000–0031 (32), and preview `/api/health` is ok with `db_tls: true`.
- [ ] **Decide:** a business that Xero disconnects (`invalid_grant`) is deleted after **30 days** (a disconnect in FlowStack: within 24 h). Shorter or longer?
- [ ] `pnpm deploy:check` against a remote database now needs `FLOWSTACK_ALLOW_REMOTE=1` and `--remote-confirmed` (DEPLOY.md updated). The guard also runs inside `openDb` for every script; Vercel is exempt.
- [ ] Neon restore window is **6 hours** (Free plan). Decide whether to buy a longer window. After any restore, run the nightly cron by hand before reopening the app (data-inventory.md, Backups).
- [ ] Neon encryption at rest (AES-256): put the link to Neon's security page and a screenshot in the evidence pack.
- [ ] Anthropic: arrange **zero data retention** for the API org used by Ask and the crawler (it's an account setting with Anthropic, not code), and keep the confirmation for the evidence pack.
- [ ] Decide the gaps in data-inventory.md: deleting users with no orgs left (and erasure requests), waitlist retention (proposed 12 months), `payments_log` (proposed 6 years). Also confirm the proposed lawful bases with a lawyer.

## After pushing `security` (Phase 4)
- [ ] Watch the first run of the new **security** workflow. Two jobs have never run against this repo:
  - **gitleaks** scans the whole git history. I couldn't run it on the laptop (the download was blocked), so a first-run hit is possible. If one is a real secret, rotate it (removing it from history doesn't make it safe again). If it's a false positive, add a `.gitleaks.toml` allowlist.
  - **semgrep** (OWASP Top 10 + TypeScript rules) fails on any finding. Expect some findings on the first run; send me the log and I'll fix or justify each one.
- [ ] GitHub → Settings → Code security: turn on **Dependabot alerts** and **Dependabot security updates**. `.github/dependabot.yml` adds weekly version-update PRs against `dev`.
- [ ] Optional: protect `main` so the `ci` and `security` checks must pass before a merge.
- [ ] We use Semgrep, not CodeQL: CodeQL on a private repo needs GitHub's paid Code Security add-on. Switch if you buy it.
- [ ] **Review 5 licences** (marked `pending` in `security/licences.yaml`; reasons in `docs/security/third-party-licences.md`): `lightningcss` (MPL-2.0), `caniuse-lite` (CC-BY-4.0, credited in NOTICE), `@img/sharp-*` (LGPL-3.0 libvips), and **`sentry`** (the Sentry CLI, FSL-1.1: any use except a product that competes with Sentry; not on your allow/review/block lists). Change `status: pending` to `reviewed` for each you accept.
- [ ] `pnpm audit` today: 8 moderate, 0 high or critical. CI only fails on high or critical.
- [ ] `docs/security/data-sources.md`: confirm the Xero App Store terms allow reuse of listing content (ideally in writing from Xero's partner team), and add the Open Government Licence credit for Companies House facts to the vendor page.

## After merging `security` (Phase 5)
- [ ] Migration 0031 makes `audit_log` append-only and chains the rows already there. Right after the merge deploys, run `pnpm audit:verify` against production (`FLOWSTACK_ALLOW_REMOTE=1 … --remote-confirmed`): it must say `audit chain OK`. Keep the printed anchor and last hash.
- [ ] **Audit export (S8):** set up a monthly export of `audit_log` to storage with object lock (S3 Object Lock in compliance mode, or Vercel Blob if it offers retention locks by then), kept 13+ months. Tell me which and I'll write the export job. Until then, nothing deletes audit rows.
- [ ] **Alert routing:** alerts go to the logs (`security alert`, field `alert`) and, with `SENTRY_DSN` set, to Sentry tagged `security_alert`. In Sentry, add an alert rule "event has tag `security_alert`" → email/Slack to you. Without Sentry, add a Vercel log drain with an alert on the `security alert` message.
- [ ] Check the thresholds in `lib/security/alerts.ts` after a few weeks of real traffic (`xero_401` in particular has no baseline yet).
- [ ] The daily summary shows up in the review queue as **Security: daily summary** (high priority if anything alerted). Dismiss each one once read.
- [ ] Read `docs/security/incident-response.md`, check the names (Vinu lead, Luke backup), and keep an offline copy. Try `pnpm incident:revoke-all` and `pnpm incident:rotate` once on a local or preview database so you know what they do.
- [ ] Sentry v11 no longer has `sendDefaultPii`; `dataCollection` in `instrumentation.ts` is its replacement and collects nothing extra. Mention this if Xero's reviewer asks for `sendDefaultPii: false`.

## After pushing `security` (Phase 6)
- [ ] **Legal text:** `/privacy`, `/terms` and `docs/legal/dpa-template.md` are drafts marked DRAFT, NOT LEGAL ADVICE. Give them to your lawyer; fill every [square bracket] (company name and number, address, privacy contact email, plans and refunds, liability, governing law). Send me the final text and I'll replace the drafts and remove the banner.
- [ ] **ICO registration:** register with the ICO (data protection fee) and send me the number for the privacy page.
- [ ] **Sentry region:** check the DSN host in Vercel. `*.ingest.de.sentry.io` = EU; `*.ingest.sentry.io` = US. If US, keep it (it's in the sub-processor list as US) or move to an EU-region Sentry org. Tell me which and I'll update `lib/legal/processors.ts`.
- [ ] **DPAs:** accept the DPA in each provider's dashboard (Vercel, Neon, Stripe, Sentry, Anthropic) and keep copies. Confirm the transfer safeguard listed for each in `docs/security/sub-processors.md` against its current DPA.
- [ ] **Email provider:** when you choose one, add it to `lib/legal/processors.ts` (`pnpm subprocessors:doc`) and give customers 30 days' notice, as the DPA template promises.
- [ ] Data location (S9) checked: Neon is London (`aws-eu-west-2`), Vercel functions London (`lhr1`). Nothing to move.
- [ ] **Decide:** should disconnecting also cancel Stripe? Today only "Delete my account and data" does; the nightly deletion after a disconnect leaves the Stripe subscription running (data-inventory Gap 5). I'd make it cancel.
- [ ] Try "Download this business's data" and "Delete my account and data" (Settings → Your data) on a preview with a test account.

## Phase 7 (Xero certification readiness)
- [ ] **Official Xero buttons:** download the "Sign in with Xero" and "Connect to Xero" artwork from Xero's developer site (branding guidelines) and save them as `public/xero/sign-in-with-xero.svg` and `public/xero/connect-to-xero.svg`, unchanged. The app switches to them automatically; until then it shows plain text buttons. I couldn't fetch Xero's pages from here (they need a browser).
- [ ] Fill in the table at the end of `docs/security/xero-certification.md`: the version or date of Xero's certification checkpoints, branding guidelines and security standard pages, and the date you checked them.
- [ ] Confirm in the Xero developer portal that the Developer Platform Terms are accepted, and record the plan (Core now; Plus needs certification, near 50 connections).
- [ ] **Decide on 2 scopes** we request but never call: `accounting.contacts.read` and `accounting.reports.aged.read`. I'd drop both until a feature needs them (change `XERO_SCOPES` in Vercel; existing connections keep working, new ones ask for less). Xero reviews scopes against use.
- [ ] **ZAP scan:** if previews are password-protected, add the repository secret `VERCEL_AUTOMATION_BYPASS_SECRET` (Vercel → Project → Deployment Protection → Protection Bypass for Automation). Then run the `zap` workflow once by hand on a preview URL, send me the report, and I'll triage it and switch the scan to failing.
- [ ] Confirm the TLS answer in `docs/security/xero-assessment-answers.md` (S2) from Vercel, then paste S1–S10 into Xero's questionnaire when you apply.
- [ ] Book an external pen test before the 1,000-connection advanced assessment (budget).

## Laptop
- [ ] Remove the production Neon URLs from `.env.local` (`DATABASE_URL` and `DATABASE_URL_UNPOOLED` point at `ep-bold…`). Every script that opens a database now refuses a remote one unless `--remote-confirmed` and `FLOWSTACK_ALLOW_REMOTE=1` (Phase 3: the guard runs in `openDb`).
- [ ] Your personal email was in the repo (crawler User-Agent, `.env.example`, `BACKEND.md`, `scripts/vercel-env.sh`, two tests). It's removed on `security`, but it stays in git history. The crawler sent it to every vendor site it fetched. Optional: set `CRAWL_CONTACT` to a role address.

## Decisions (SECURITY-BUILD §Owner actions)
1. Session lifetimes: built as proposed (members 8 h idle / 7 days; admins 30 min / 12 h). Change them via `SESSION_*` / `ADMIN_*` env.
2. secretbox vs AES-256-GCM wording: secretbox kept (authenticated, 256-bit, meets S1).
3. Upstash vs Postgres for rate limits: Postgres unless you say otherwise (Phase 2).
4. External pen test timing.

(The Vercel, Neon, Xero portal, GitHub and legal items from SECURITY-BUILD are added as each phase reaches them.)
