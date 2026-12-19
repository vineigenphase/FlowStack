/**
 * Security headers (SECURITY-BUILD §2.1, Xero S2/S5/S6). Pure functions so tests check the exact policy.
 * - STATIC_HEADERS go on every response (next.config.ts headers()).
 * - The CSP carries a per-request nonce and is set by proxy.ts on pages. Report-only until CSP_ENFORCE=true.
 */

/** HSTS without `preload` until the owner confirms the domain (owner-actions.md). */
export const HSTS = "max-age=63072000; includeSubDomains";

export const STATIC_HEADERS: { key: string; value: string }[] = [
  { key: "Strict-Transport-Security", value: HSTS },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
];

export const CSP_REPORT_PATH = "/api/csp-report";

export function newNonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Buffer.from(b).toString("base64");
}

/**
 * The policy. Style *attributes* (React style={{…}}) need style-src-attr 'unsafe-inline'; they can't run script.
 * Elements (<style>, <script>) need the nonce. 'unsafe-eval' only in `next dev` (React's dev tooling).
 */
export function buildCsp(nonce: string, opts: { dev?: boolean } = {}): string {
  const directives: [string, string][] = [
    ["default-src", "'self'"],
    ["script-src", `'self' 'nonce-${nonce}' 'strict-dynamic'${opts.dev ? " 'unsafe-eval'" : ""}`],
    ["style-src", `'self' 'nonce-${nonce}'`],
    ["style-src-attr", "'unsafe-inline'"],
    ["img-src", "'self' data: blob:"],
    ["font-src", "'self'"],
    // Sentry runs server-side only and there is no browser analytics, so the browser talks to us alone.
    ["connect-src", "'self'"],
    ["frame-src", "https://js.stripe.com https://checkout.stripe.com"],
    // A form that 302s onward counts: sign-in POSTs to /start, which redirects to Xero.
    ["form-action", "'self' https://login.xero.com https://checkout.stripe.com"],
    ["frame-ancestors", "'none'"],
    ["base-uri", "'none'"],
    ["object-src", "'none'"],
    ["report-uri", CSP_REPORT_PATH],
    ["report-to", "csp"],
  ];
  const policy = directives.map(([k, v]) => `${k} ${v}`).join("; ");
  return opts.dev ? policy : `${policy}; upgrade-insecure-requests`;
}

export function cspHeaderName(enforce: boolean): string {
  return enforce ? "Content-Security-Policy" : "Content-Security-Policy-Report-Only";
}
