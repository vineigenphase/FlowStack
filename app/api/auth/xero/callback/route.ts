import { timingSafeEqual } from "node:crypto";
import { NextResponse, after, type NextRequest } from "next/server";
import { handle } from "@/lib/api";
import { env } from "@/lib/env";
import { log } from "@/lib/log";
import { getOAuthState, getSession } from "@/lib/auth/session";
import { completeConnect } from "@/lib/auth/connect";
import { AccessDeniedError } from "@/lib/access";
import { executeRefresh, startRefresh, type RunRow } from "@/lib/sync/refresh";
import { errorText } from "@/lib/sync/error-text";
import { safeNext, sameOrigin } from "@/lib/ui/signin";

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
  // fs_oauth (verifier, state, invite, next) is single-use: read it, then clear it whatever happens next.
  const oauth = await getOAuthState();
  const saved = { state: oauth.state, verifier: oauth.verifier, invite: oauth.invite ?? null, next: oauth.next };
  oauth.destroy();

  const err = url.searchParams.get("error");
  if (err) return redirectTo(`/connect?error=${XERO_ERRORS.has(err) ? err : "xero_error"}`);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (!code || !state || !saved.state || !saved.verifier || !stateMatches(state, saved.state)) {
    return redirectTo("/connect?error=expired");
  }
  const { verifier, invite } = saved;
  // Checked again here as well as in /start: a cookie set before this fix could still hold a bad value.
  const next = safeNext(saved.next);

  let result;
  try {
    result = await completeConnect(code, verifier, { invite });
  } catch (e) {
    // NEXT-STEPS P0.5: invite-only and this person isn't approved (their Xero connection was removed again).
    if (e instanceof AccessDeniedError) return redirectTo("/connect?error=invite_only");
    throw e;
  }
  const { user, orgIds, created, capped } = result;

  const s = await getSession();
  s.userId = user.id;
  s.email = user.email;
  s.isAdmin = user.isAdmin;
  if (orgIds[0]) s.activeOrgId = orgIds[0];
  await s.save();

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
  if (next && (user.isAdmin || !next.startsWith("/admin"))) return redirectTo(next);
  if (!orgIds.length) return redirectTo(`/connect/limit?capped=${capped.length}`);
  const tail = capped.length ? `&capped=${capped.length}` : "";
  if (runs[0]) return redirectTo(`/connect/progress?run=${runs[0].run.id}${tail}`);
  return redirectTo(`/app/${orgIds[0]}${capped.length ? `?capped=${capped.length}` : ""}`);
});
