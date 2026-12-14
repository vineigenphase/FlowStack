# Incident response (SECURITY-BUILD §5.4, Xero S10)

Written 14 Dec 2026. Keep a printed or offline copy: during an incident the app, Vercel or GitHub may be what's down.

## Who decides
- **Incident lead: Vinu.** Backup: **Luke**, when Vinu can't be reached within 30 minutes.
- The lead decides severity, containment and every notification. Anyone can declare a suspected incident.

## Severity
| Level | Means | Examples | Respond |
|---|---|---|---|
| **SEV1** | Customer data or Xero tokens exposed, or likely to be | token key leaked; database dump outside Neon; an attacker signed in as a user or admin; broken audit chain with no innocent cause | now, day or night |
| **SEV2** | A security control failed, no sign data left | auth bypass found before use; secret committed to git; CSP violation from our own scripts; admin sign-in from a new country nobody recognises | within 4 hours |
| **SEV3** | Suspicious, contained | brute-force sign-in attempts (alert `signin_failures`); `invalid_grant` spike; dependency advisory (high) | next working day |

When unsure, pick the higher level. It can be lowered later.

## Where alerts come from (SECURITY-BUILD §5.3)
Every alert is an audit row `security.alert`, a `security alert` log line with `alert: <key>`, and a Sentry message tagged `security_alert` (when `SENTRY_DSN` is set). The nightly summary lands in the review queue as **Security: daily summary**.

| Alert key | Fires on |
|---|---|
| `signin_failures` | 10+ failed sign-ins from one IP (hash) in 10 minutes |
| `invalid_grant_spike` | 5+ Xero `invalid_grant` in an hour |
| `xero_401` | 5+ Xero 401s after a token refresh, in an hour |
| `auth_rate_limited` | any 429 on an auth route |
| `auth_5xx` | any 5xx on `/api/auth/*` |
| `csp_own_script` | a CSP violation whose source file is on our own origin |
| `admin_new_country` | an admin signed in from a country none of their earlier sign-ins came from |
| `audit_chain_broken` | the nightly `audit:verify` found an edited, removed or out-of-order row |

## First hour
1. **Open a log** (a private doc): time, who, what you saw, every action taken. Times in UTC.
2. **Contain.** Pick what fits; when in doubt, do all of it:
   - Sign everyone out and replace secrets: `pnpm incident:rotate` (prints new values and the Vercel steps). Run against production with `FLOWSTACK_ALLOW_REMOTE=1 … --remote-confirmed`.
   - Cut Xero access for every business: `pnpm incident:revoke-all`. It marks connections `error`, **not** `revoked`, so retention doesn't delete everyone's data in 24 h. Businesses must reconnect within **30 days** or retention deletes their data.
   - Turn off dev tools: set `DEV_TOOLS` to empty in Vercel (Production and Preview) and redeploy.
   - Leaked database credentials: reset the Neon role passwords (Neon console → Roles), update `DATABASE_URL*` in Vercel, redeploy.
   - Leaked Xero client secret: generate a new one in the Xero developer portal, update `XERO_CLIENT_SECRET`, redeploy.
   - Leaked Stripe key: roll it in the Stripe dashboard, update Vercel, redeploy.
3. **Preserve evidence** before anything rotates out:
   - `pnpm audit:verify` against production; save the output (anchor and last hash).
   - Export the audit log for the period (`/admin/audit` with date filters, or SQL as the owner role).
   - Vercel → Logs (download what you can; Vercel keeps them only briefly), Sentry issues, Neon operations log.
   - **Don't** restore a Neon backup yet: it can destroy evidence. Neon keeps only **6 hours** of history on the current plan, so if you need the pre-incident state, create a branch from a point in time first (a branch, not a restore).
4. **Assess**: what was exposed (which tables: `data-inventory.md`), which businesses and people, since when, is it still going on.

## Notify
- **Xero: immediately** at **api@xero.com** for any possible exposure of Xero data or tokens (Developer Platform terms). Say what happened, when, which tenants, and what you've revoked. Don't wait to know everything.
- **ICO: within 72 hours** of becoming aware of a personal-data breach that's likely to risk people's rights and freedoms (UK GDPR art. 33): https://ico.org.uk/for-organisations/report-a-breach/. If you decide not to report, write down why in the log.
- **Affected businesses and people: without undue delay** if the risk to them is high (art. 34).
- **Sub-processors** if the breach came through them, or they need to act (Neon, Vercel, Stripe, Anthropic).
- Don't post publicly before Xero and affected customers know.

## After a Neon restore
A restore brings back businesses that were deleted after the restore point. Before reopening the app, run the nightly job by hand so they're deleted again:
`curl -H "Authorization: Bearer $CRON_SECRET" https://<app>/api/cron/nightly`
Then `pnpm audit:verify`: rows written after the restore point are gone, so the chain ends earlier; note the new last hash in the log.

## Message templates
**To Xero (api@xero.com)**, subject "FlowStack: security incident [date]":
> We are FlowStack (Xero app: <client id>). On <date/time UTC> we found <what happened>. Possibly affected: <n> connected organisations (tenant ids attached). Xero data involved: <tokens / report totals / supplier names / none known>. Done so far: <revoked all refresh tokens at <time>, rotated secrets, …>. Next update by <time>. Contact: <name, phone>.

**To an affected business:**
> On <date> we found <plain description>. Your <what data> may have been seen by someone outside FlowStack. We have <what we did>. Your Xero books themselves were not changed: FlowStack can only read them. What you should do: reconnect Xero at <link> (we removed our access as a precaution); <anything else>. If you have questions, reply to this email or call <number>. We're sorry.

**ICO report:** use the ICO form. Have ready: what happened, when you found out, categories and approximate number of people and records, likely consequences, what you've done, contact details.

## Post-incident review (within 2 weeks)
Blameless, written up in the log doc:
1. Timeline (UTC), from first sign to all clear.
2. Root cause, and why existing controls didn't stop or catch it sooner.
3. What worked, what didn't (including this runbook).
4. Actions, each with an owner and a date. Add tests for anything code-related.
5. Close with a final note to Xero and affected businesses if they were told.
