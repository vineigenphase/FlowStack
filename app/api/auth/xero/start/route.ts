import { NextResponse, type NextRequest } from "next/server";
import { handle, HttpError } from "@/lib/api";
import { env } from "@/lib/env";
import { getOAuthState } from "@/lib/auth/session";
import { authorizeUrl, newPkce } from "@/lib/xero/oauth";
import { connectionUse } from "@/lib/me";
import { safeNext } from "@/lib/ui/signin";
import { ipKey, rateLimit } from "@/lib/http/rate-limit";

export const dynamic = "force-dynamic";

/**
 * PKCE verifier + state + nonce in the short-lived fs_oauth cookie → 302 to Xero's consent screen (SECURITY-BUILD §1.1).
 * GET or POST; always a 302, never HTML (S2). Scopes and redirect_uri come only from env; nothing in the request sets them.
 */
async function start(req: NextRequest) {
  await rateLimit("auth", ipKey(req), req);
  if (!env().XERO_CLIENT_ID || !env().XERO_CLIENT_SECRET) {
    throw new HttpError(503, "Xero app not configured: set XERO_CLIENT_ID and XERO_CLIENT_SECRET (or use /api/dev/login in fixtures mode)");
  }
  const q = new URL(req.url).searchParams;
  // v1.1 I: at the plan's connection cap, explain first. "confirm=1" carries on (sign in / reconnect always works).
  if (q.get("confirm") !== "1" && (await connectionUse()).full) {
    return NextResponse.redirect(new URL("/connect/limit", env().APP_URL), 302);
  }
  const p = newPkce();
  const s = await getOAuthState();
  s.verifier = p.verifier;
  s.state = p.state;
  s.nonce = p.nonce;
  // NEXT-STEPS P0.5: an invite code typed on /connect rides along to the callback (checked there, after sign-in).
  const invite = q.get("invite")?.trim();
  s.invite = invite ? invite.slice(0, 40) : undefined;
  // Where to land after sign-in (e.g. an /admin page). Same-site paths only.
  s.next = safeNext(q.get("next"));
  await s.save();
  return NextResponse.redirect(authorizeUrl({ ...p, promptLogin: q.get("reauth") === "1" }), 302);
}

export const GET = handle(start);
export const POST = handle(start);
