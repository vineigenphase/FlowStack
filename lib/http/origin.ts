/**
 * CSRF defence in depth on top of SameSite=Lax (SECURITY-BUILD §2.2, Xero S6): a state-changing request must come
 * from our own origin. Origin is used when the browser sends it; otherwise Referer; neither → refused.
 * No imports beyond the standard library, so proxy.ts can use it.
 */
export const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * The only write routes that skip the Origin check, each authenticated another way:
 * Stripe (signature on the raw body), Vercel Cron (Bearer CRON_SECRET, constant time), CSP reports (no state; rate limited).
 */
export const ORIGIN_EXEMPT = [/^\/api\/stripe\/webhook$/, /^\/api\/cron\/[a-z-]+$/, /^\/api\/csp-report$/];

export function originExempt(pathname: string): boolean {
  return ORIGIN_EXEMPT.some((re) => re.test(pathname));
}

export function sameSiteRequest(req: Request, appUrl: string): boolean {
  let want: string;
  try {
    want = new URL(appUrl).origin;
  } catch {
    return false;
  }
  const origin = req.headers.get("origin");
  if (origin) return origin === want;
  const referer = req.headers.get("referer");
  if (!referer) return false;
  try {
    return new URL(referer).origin === want;
  } catch {
    return false;
  }
}

/** Throws a 403 HttpError unless the request comes from APP_URL's origin. */
export async function assertSameOrigin(req: Request) {
  const { env } = await import("@/lib/env");
  if (sameSiteRequest(req, env().APP_URL)) return;
  const { HttpError } = await import("@/lib/api");
  throw new HttpError(403, "This request didn't come from FlowStack");
}
