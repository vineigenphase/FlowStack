/**
 * Runs before every page and API route (SECURITY-BUILD §2.1–2.2):
 * - pages get a per-request CSP nonce (Content-Security-Policy-Report-Only until CSP_ENFORCE=true);
 * - POST/PUT/PATCH/DELETE under /api must come from APP_URL's origin, except Stripe's webhook, Vercel Cron and CSP
 *   reports (each authenticated another way). Route handlers keep their own auth checks; this is defence in depth.
 * Static headers (HSTS, nosniff, …) are in next.config.ts so they also cover static files.
 */
import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, cspHeaderName, CSP_REPORT_PATH, newNonce } from "@/lib/http/csp";
import { originExempt, sameSiteRequest, WRITE_METHODS } from "@/lib/http/origin";

const appUrl = () => process.env.APP_URL || "http://localhost:3000";

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (pathname.startsWith("/api/")) {
    if (WRITE_METHODS.has(req.method) && !originExempt(pathname) && !sameSiteRequest(req, appUrl())) {
      const requestId = crypto.randomUUID().slice(0, 13);
      return NextResponse.json(
        { code: "FORBIDDEN", message: "This request didn't come from FlowStack", retryable: false, requestId, error: "This request didn't come from FlowStack" },
        { status: 403, headers: { "x-request-id": requestId } },
      );
    }
    return NextResponse.next();
  }

  const nonce = newNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development" });
  const header = cspHeaderName(process.env.CSP_ENFORCE === "true");
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  // Next reads the nonce from the request's CSP header (either name) and puts it on its own scripts.
  requestHeaders.set("Content-Security-Policy", csp);
  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set(header, csp);
  res.headers.set("Reporting-Endpoints", `csp="${CSP_REPORT_PATH}"`);
  return res;
}

export const config = {
  matcher: [
    // Every API request, prefetch header or not (the Origin check must not be skippable).
    "/api/:path*",
    // Pages, minus static assets and router prefetches (which don't render HTML that needs a nonce).
    {
      source: "/((?!api/|_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
