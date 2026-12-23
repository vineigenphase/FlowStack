import type { NextConfig } from "next";
import { STATIC_HEADERS } from "./lib/http/csp";

// ENGINE-V2: the app database engine v2 ranks from (read at runtime by lib/rank/v2/apps.ts).
const APPDB = ["./data/xero-apps/listings.json", "./data/xero-apps/matches.json"];

const config: NextConfig = {
  // SECURITY-BUILD §2.1: no X-Powered-By; HSTS, nosniff, Referrer-Policy, Permissions-Policy, COOP, XFO everywhere.
  // The CSP (per-request nonce) is set in proxy.ts.
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: STATIC_HEADERS },
      // App logos are vendor SVGs: never run script or load anything if one is opened directly.
      { source: "/logos/:file*", headers: [{ key: "Content-Security-Policy", value: "default-src 'none'; img-src data:; style-src 'unsafe-inline'; sandbox" }, { key: "Cache-Control", value: "public, max-age=604800" }] },
    ];
  },
  // e2e runs its own dev server alongside a normal one; keep their build folders apart.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  // PGlite ships WASM + data files; keep these out of the server bundle.
  serverExternalPackages: ["@electric-sql/pglite", "libsodium-wrappers", "pino"],
  // Read from disk at runtime (fs + process.cwd()), so the bundler can't see them: ship them explicitly.
  outputFileTracingIncludes: {
    "/api/**": ["./catalog/**/*.yaml", ...APPDB],
    "/app/**": ["./catalog/**/*.yaml", "./mocks/**/*.json", ...APPDB],
    // ENGINE-V2 review page reads the app database files.
    "/admin/**": ["./catalog/**/*.yaml", ...APPDB],
    // Fixture mode on a preview deployment (XERO_MODE=fixtures).
    "/api/orgs/**": ["./fixtures/xero/**/*.json"],
    // /demo builds the sample business from fixtures on first use (NEXT-STEPS P0.2).
    "/demo": ["./fixtures/xero/**/*.json", "./catalog/**/*.yaml", ...APPDB],
    // Value engine: the landing page's sample "What it's worth" and the directory's "£ / year for you".
    "/": ["./catalog/**/*.yaml", ...APPDB],
    "/apps": ["./catalog/**/*.yaml", ...APPDB],
    // Front-end mock mode (NEXT_PUBLIC_API_MODE=mock, UI-SPEC §3).
    "/api/mock/**": ["./mocks/**/*.json"],
  },
};

export default config;
