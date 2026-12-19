# Data inventory (SECURITY-BUILD Phase 3, S7)

Written 14 Dec 2026 from `db/schema.ts` at the commit after a0f430e. Update it in the same PR as any schema change that adds personal or sensitive data.

**Lawful basis** (UK GDPR art. 6) is a **proposal**: the owner and a lawyer confirm it before certification. "Contract" = needed to give the service the business signed up for. "Legitimate interests" = security, fraud and abuse prevention. "Consent" = an opt-in the person ticked.

**Who can read**
- *Org members*: the app role through `withOrg`, limited by Postgres RLS to their own org (every table in `TENANT_TABLES`).
- *Server*: the owner connection (`adminDb`), used only by server code for cross-org work (sign-in, cron, firms, peer prices, admin).
- *Admins*: people who are `users.is_admin` **and** in `ADMIN_EMAILS`, through `/admin` pages (audit-logged).

## By design, we don't store
- Raw transactions (invoices, bills, bank lines, journals) or report payloads. Sync reduces them to statement totals and **monthly supplier totals**.
- Card or bank details (Stripe holds them; we keep ids and statuses).
- Raw IP addresses (HMAC with `IP_HASH_SALT`; no salt set → nothing stored).
- Xero access or refresh tokens in plain text.

## Encryption
| Layer | What | How |
|---|---|---|
| Storage (all tables, backups) | Neon | AES-256 at rest, managed by Neon. Evidence: Neon's security docs page (confirm the current URL, then put the link and a screenshot in the evidence pack) |
| Transport | app ↔ Neon, browser ↔ app | TLS (`/api/health` reports `db_tls`); HSTS on the app |
| Application, column level | `xero_connections.enc_access`, `xero_connections.enc_refresh` | libsodium secretbox (XSalsa20-Poly1305, 256-bit key), key from `TOKEN_ENC_KEYS` (Vercel secret, never in the DB), `key_version` per row, `pnpm keys:rotate` |
| Application, cookie | session cookie | sealed with `SESSION_SECRET`; holds only the session id |

No other column is application-encrypted. Stripe customer and subscription ids are identifiers, not secrets (SECURITY-BUILD §3).

## Personal data
| Table.column | What | Basis | Kept for | Read by |
|---|---|---|---|---|
| `users.email`, `name`, `xero_user_id`, `job_title` | the person who signs in with Xero | contract | while they have an account; Settings → "Delete my account and data" deletes the row at once (Phase 6) | server, admins; org members see names of their org's members |
| `sessions.ip_hash`, `ua` (browser family), timestamps | sign-in sessions | legitimate interests (security) | 90 days after the session ends (`purgeOldSessions`) | server only |
| `audit_log.actor`, `target` (may hold user id, org id, IP hash, browser family, and on sign-ins the country code from Vercel) | who did what | legitimate interests (S8) | at least 13 months: rows younger can't be deleted (trigger, migration 0031); nothing purges older ones yet | admins via `/admin/audit` (email shown for users; IP hash and browser hidden) |
| `waitlist.email`, `name`, `company`, `role`, `industry`, `consent_at` | landing-page sign-ups | consent | **no limit yet**; see Gaps | server, admins |
| `quote_requests.reply_to` | email the person gave for vendor replies | consent (given per request) | until the org is deleted | org members, admins (they send it to vendors) |
| `reviews.body`, `role`, `user_id`; `review_followups.note` | verified reviews | contract; published reviews are public by the reviewer's choice | until the org is deleted or withdrawn | org members; public once published; admins moderate |
| `flag_feedback.note`, `cashflow_acceptances.accepted_by` / `note`, `app_status_answers.user_id` | answers and notes from users | contract | until the org is deleted | org members, admins |
| `firm_members`, `firm_invites` | which users belong to an accounting firm | contract | until the firm or user is deleted | firm members (server checks), admins |
| `contributions.user_id` | what a person gave back (table only; nothing writes rows yet) | contract | kept after the org goes (`org_id` set to null) | server only |
| `reward_ledger.user_id` | review rewards (table only; nothing writes rows yet) | contract | not set | server only |
| `rate_limits.key` | bucket key: HMAC of IP, or user/org id | legitimate interests | 1 day idle | server only |
| `guest_actions` | what a `/demo` guest clicked | legitimate interests | 24 h (`purgeGuests`) | server only |

## Sensitive commercial data (the business's books)
All carry `org_id`, sit under RLS, and are deleted with the org (ON DELETE CASCADE).

| Table | What | Basis | Kept for |
|---|---|---|---|
| `orgs` | name, currency, FY end, industry, opt-ins (`share_prices`, `ask_ai`, `digest_opt_in`) | contract | until disconnect (below) |
| `xero_connections` | tenant id, **encrypted tokens**, scopes, status, `disconnected_at` | contract | until disconnect |
| `accounts`, `account_maps` | chart of accounts and our mapping | contract | until disconnect |
| `statements`, `statement_lines`, `trial_balance` | P&L, balance sheet, derived cash flow and trial balance **totals** | contract | until disconnect (each refresh adds a run) |
| `supplier_spend` | one total per supplier per month (name + amount) | contract | **24 months** (`purgeOldSupplierSpend`), or until disconnect |
| `detected_apps`, `app_state_history` | apps found in bills, 12-month spend | contract | until disconnect |
| `flags`, `recommendations`, `recommendations_v2`, `line_overrides`, `shortlist`, `org_essentials`, `installs`, `checkins` | our analysis and the user's choices | contract | until disconnect |
| `price_observations` | what a consenting business pays each app per month | consent (`share_prices`) | until disconnect; leaves `lib/prices` only as aggregates of 10+ businesses |
| `subscriptions`, `payments_log` | Stripe ids, plan, status; event summaries | contract; legal obligation (accounting records) | subscriptions until disconnect; `payments_log` not purged (**see Gaps**) |
| `proposals` | a firm's list of fixes for a client, shared by link | contract | until the firm or org is deleted |
| `review_queue` | items for a person to check (may name accounts or suppliers) | contract | open: until resolved; closed: **24 months** after closing |

Global, not personal: `apps`, `fingerprints`, `integrations`, `app_facts`, `crawl_pages` (public vendor pages), `xero_app_listings`, `access_codes`.

## Deleting a business
- **Disconnect in FlowStack** (`status = revoked`): deleted at the next nightly run, so within 24 h.
- **Xero drops the grant** (`invalid_grant`: disconnected in Xero, or unused for 60 days; `status = error`): deleted 30 days later. **Owner decision**, see owner-actions.
- Reconnecting before then cancels the deletion. Sample orgs are never deleted.
- Deleting the `orgs` row cascades to every table above. One `audit_log` row records it (`org.data_deleted`, org id only, never the name).

## Backups and restores
- Neon point-in-time restore. **Window: 6 hours** (`history_retention_seconds = 21600` on project FlowStack, Free plan; checked 14 Dec 2026). A paid plan allows longer; owner decision.
- So a deleted business stays recoverable from history for up to 6 h after deletion, then is gone from Neon.
- **After any restore:** run the nightly retention job by hand (`GET /api/cron/nightly` with the cron secret) **before** reopening the app, so businesses deleted after the restore point are deleted again. In the incident runbook (Phase 5).
- The `preview` branch has its own data (tenant data cleared 6 Nov 2026) and its own history. It's not a backup of production.

## Data leaving us
| To | What | When |
|---|---|---|
| Xero | OAuth and API calls (read-only scopes) | every refresh |
| Anthropic (Claude API) | **Ask:** a summary of the business (industry, size band, app names, which finance jobs need a look; never amounts or transactions), only when `orgs.ask_ai` is on. **Crawler:** public vendor pages, no customer data | per request; inference only, no training. **Zero data retention must be arranged with Anthropic at the account level**; nothing in the code turns it on. See owner-actions |
| Stripe | org or firm name, plan, billing email typed into Checkout | checkout and webhooks |
| Vendors (quote requests) | the situation (industry, size band, markets, sites, headcount, apps kept, must-haves) and `reply_to`; never ledger amounts | when our team sends the request |
| Vercel logs | structured logs with redaction (`REDACT` in `lib/log.ts`); no tokens, no ledger rows | always |

## Gaps (to fix or decide)
1. **Users:** self-service deletion exists since Phase 6 (Settings → "Delete my account and data", `lib/privacy`). Still open: a user whose last business is deleted by retention (disconnect) keeps their account row. Proposed: delete such a user 30 days after their last org and firm go, plus an admin "delete user" action for erasure requests by email.
2. **Waitlist:** no retention limit. Proposed: delete rows 12 months after `created_at` unless approved.
3. **`payments_log`:** kept with no limit. UK records duty is 6 years for accounting records; proposed: 6 years, then purge.
4. **Audit log**: append-only and hash-chained since Phase 5 (migration 0031); kept at least 13 months. Still to do: the monthly export to object-locked storage (owner), then a purge of rows past 13 months once each is exported.
5. **Stripe on retention deletion:** account deletion cancels the business's Stripe subscription; the nightly deletion after a disconnect does not (it deletes our `subscriptions` row only). Proposed: call `cancelSubscriptionsFor` in `purgeDisconnectedOrgs` too. Until then, disconnecting doesn't stop billing at Stripe.
6. Restore window of 6 h may be too short for incident recovery; a longer window also means deleted data lingers longer. Owner decision.
