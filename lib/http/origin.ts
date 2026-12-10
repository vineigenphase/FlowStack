/**
 * CSRF defence in depth on top of SameSite=Lax (SECURITY-BUILD §2.2, Xero S6): a state-changing request must come
 * from our own origin. Origin is used when the browser sends it; otherwise Referer; neither → refused.
 */
import { env } from "@/lib/env";
import { HttpError } from "@/lib/api";

export function sameSiteRequest(req: Request, appUrl: string = env().APP_URL): boolean {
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

export function assertSameOrigin(req: Request) {
  if (!sameSiteRequest(req)) throw new HttpError(403, "This request didn't come from FlowStack");
}
