# Owner actions (SECURITY-BUILD.md). Claude Code can't do these

Started 10 Dec 2026; added to in each phase.

## Before merging `hotfix/open-redirect`
- [ ] Merge to main. Note: `tests/crawl.test.ts` "facts go stale" fails on main as well as on the hotfix (a fixed 2027-03-01 date that stopped working around 1 Dec). The fix is on `security`, not in the hotfix.

## Before merging `security` to main
- [ ] **Run this read-only query on prod** (migration 0026 adds a unique constraint):
  `select xero_user_id, count(*) from users where xero_user_id is not null group by 1 having count(*) > 1;`
  It must return 0 rows. Preview: 0 rows (checked 10 Dec 2026).
- [ ] Everyone is signed out once after the merge. The cookie is renamed to `__Host-fs_session` and old cookies have no session record.
- [ ] `users.is_admin` is no longer set at sign-in. Check that both admins already have `is_admin = true` in prod (they should, from earlier sign-ins), or grant it via `POST /api/admin/users/:id/admin`.
- [ ] Vercel (Production + Preview): set `TOKEN_ENC_KEYS=v1:<the current TOKEN_ENC_KEY>`. The old variable still works as v1, so this can wait. Also set `IP_HASH_SALT` (`openssl rand -base64 32`); without it no IP hash is stored.
- [ ] Optional: try `prompt=login` on preview with `XERO_PROMPT_LOGIN=true` (Xero doesn't advertise support), then decide whether to turn it on in prod.

## Laptop
- [ ] Remove the production Neon URLs from `.env.local` (`DATABASE_URL` and `DATABASE_URL_UNPOOLED` point at `ep-bold…`). Scripts now refuse remote databases unless `--remote-confirmed` and `FLOWSTACK_ALLOW_REMOTE=1`. `keys:rotate` is guarded now; the other scripts get the guard in Phase 3.
- [ ] Your personal email was in the repo (crawler User-Agent, `.env.example`, `BACKEND.md`, `scripts/vercel-env.sh`, two tests). It's removed on `security`, but it stays in git history. The crawler sent it to every vendor site it fetched. Optional: set `CRAWL_CONTACT` to a role address.

## Decisions (SECURITY-BUILD §Owner actions)
1. Session lifetimes: built as proposed (members 8 h idle / 7 days; admins 30 min / 12 h). Change them via `SESSION_*` / `ADMIN_*` env.
2. secretbox vs AES-256-GCM wording: secretbox kept (authenticated, 256-bit, meets S1).
3. Upstash vs Postgres for rate limits: Postgres unless you say otherwise (Phase 2).
4. External pen test timing.

(The Vercel, Neon, Xero portal, GitHub and legal items from SECURITY-BUILD are added as each phase reaches them.)
