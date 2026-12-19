import { timingSafeEqual } from "node:crypto";
import { NextResponse, after, type NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { getOAuthState, startUserSession } from "@/lib/auth/session";
import { completeConnect, IdentityConflictError } from "@/lib/auth/connect";
import { adminByRow } from "@/lib/auth/admin";
import { audit, clientIp, ipHash } from "@/lib/audit";
import { checkAdminCountry, checkSignInFailures, countryOf } from "@/lib/security/alerts";
import { IdTokenError, TokenError } from "@/lib/xero/oauth";
import { errors as joseErrors } from "jose";

const JOSEError = joseErrors.JOSEError;
import { AccessDeniedError } from "@/lib/access";
import { executeRefresh, startRefresh, type RunRow } from "@/lib/sync/refresh";
import { errorText } from "@/lib/sync/error-text";
import { safeNext, sameOrigin } from "@/lib/ui/signin";
import { ipKey, rateLimit } from "@/lib/http/rate-limit";

export const dynamic = "force-dynamic";

/** The OAuth error codes Xero can send back (RFC 6749 §4.1.2.1). Anything else becomes "xero_error"; none of Xero's text is shown. */
const XERO_ERRORS = new Set([
  "access_denied",
  "invalid_request",
  "unauthorized_client",
  "unsupported_response_type",
  "invalid_scope",
  "server_error",
  "temporarily_unavailable",
]);

/** Constant-time state compare (different lengths never match). */
function stateMatches(got: string, want: string) {
  const a = Buffer.from(got);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A 302 that can only land on APP_URL's origin (SECURITY-BUILD §1.2 step 7). */
function redirectTo(path: string) {
  const appUrl = env().APP_URL;
  return NextResponse.redirect(new URL(sameOrigin(path, appUrl) ? path : "/", appUrl), 302);
}

/** Exchange the code, verify the id_token, upsert user/org/connection, start the first refresh. */
export const GET = handle(async (req: NextRequest) => {
  const url = new URL(req.url);
  await rateLimit("auth", ipKey(req), req);
  // fs_oauth (verifier, state, invite, next) is single-use: read it, then clear it whatever happens next.
  const oauth = await getOAuthState();
  const saved = { state: oauth.state, verifier: oauth.verifier, nonce: oauth.nonce, invite: oauth.invite ?? null, next: oauth.next };
  oauth.destroy();
  // Sign-in failures are audit-logged with a reason code only; never the code, tokens or Xero's text (§1.2 step 8).
  const failed = async (reason: string, to: string) => {
    await audit({ actor: "anonymous", action: "auth.sign_in", outcome: "failure", reason, source: "xero_callback", req }).catch(() => {});
    await checkSignInFailures(ipHash(clientIp(req))); // §5.3: 10+ from one IP in 10 minutes
    return redirectTo(to);
  };

  const err = url.searchParams.get("error");
  if (err) {
    const known = XERO_ERRORS.has(err) ? err : "xero_error";
    return failed(`xero_${known}`, `/connect?error=${known}`);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!saved.state || !saved.verifier || !saved.nonce) return failed("oauth_cookie_missing", "/connect?error=expired");
  if (!code || !state || !stateMatches(state, saved.state)) return failed("state_mismatch", "/connect?error=expired");
  const { verifier, invite, nonce } = saved;
  // Checked again here as well as in /start: a cookie set before this fix could still hold a bad value.
  const next = safeNext(saved.next);

  let result;
  try {
    result = await completeConnect(code, verifier, { invite }, nonce);
  } catch (e) {
    // NEXT-STEPS P0.5: invite-only and this person isn't approved (their Xero connection was removed again).
    if (e instanceof AccessDeniedError) return failed("invite_only", "/connect?error=invite_only");
    if (e instanceof IdentityConflictError) return failed(e.reason, "/connect?error=account_conflict");
    if (e instanceof IdTokenError) return failed(`id_token_${e.reason}`, "/connect?error=expired");
    if (e instanceof JOSEError) return failed(`id_token_${e.code}`.slice(0, 60), "/connect?error=expired");
    if (e instanceof TokenError) return failed(`token_${e.code}`, "/connect?error=expired");
    await audit({ actor: "anonymous", action: "auth.sign_in", outcome: "failure", reason: "internal", source: "xero_callback", req }).catch(() => {});
    throw e;
  }
  const { user, orgIds, created, capped, matched, authEventId } = result;
  const isAdmin = adminByRow(user);
  const country = countryOf(req);
  await audit({
    actor: user.id,
    action: "auth.sign_in",
    outcome: "success",
    source: "xero_callback",
    req,
    detail: { matched, orgs: orgIds.length, ...(authEventId ? { xero_auth_event_id: authEventId } : {}), ...(country ? { country } : {}) },
  });
  if (isAdmin) await checkAdminCountry(user.id, country); // §5.3: admin sign-in from a new country

  // Session fixation: the old session is discarded and a new record + cookie are issued (§1.2 step 6).
  await startUserSession(user, isAdmin, req, orgIds[0]);

  // First refresh (NEXT-STEPS P0.3): runs are created now, their steps run after the response, and the user
  // watches them on /connect/progress.
  const runs: { orgId: string; run: RunRow }[] = [];
  for (const orgId of created) {
    try {
      runs.push({ orgId, run: await startRefresh(orgId) });
    } catch (e) {
      log.error({ orgId, message: errorText(e) }, "first refresh couldn't start");
    }
  }
  after(async () => {
    for (const { orgId, run } of runs) {
      try {
        await executeRefresh(orgId, run);
      } catch (e) {
        log.error({ orgId, message: errorText(e) }, "first refresh failed");
      }
    }
  });

  // v1.1 I: businesses over the plan cap are not taken on; say so instead of failing.
  // A sign-in started from an /admin page goes back there (first refreshes still run in the background).
  if (next && (isAdmin || !next.startsWith("/admin"))) return redirectTo(next);
  if (!orgIds.length) return redirectTo(`/connect/limit?capped=${capped.length}`);
  const tail = capped.length ? `&capped=${capped.length}` : "";
  if (runs[0]) return redirectTo(`/connect/progress?run=${runs[0].run.id}${tail}`);
  return redirectTo(`/app/${orgIds[0]}${capped.length ? `?capped=${capped.length}` : ""}`);
});
