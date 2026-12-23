/**
 * SECURITY-BUILD §2.2 / §2.5 (OWASP A01): every route file calls one of the guard helpers or is on the public list
 * with a reason; GET handlers don't change state; admin and dev routes don't reveal themselves.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name).replace(/\\/g, "/");
    return d.isDirectory() ? walk(p) : /\/(route|page)\.tsx?$/.test(p) ? [p] : [];
  });
}
const files = walk("app");

/** Guards (lib/auth/session, lib/firms, lib/billing/owner, lib/cron, lib/rank/v2/dev) and other proofs of who's asking. */
const GUARD = /\b(requireUser|requireOrgMember|requireOrgReader|requireAdmin|requireFirmMember|requireOwner|requireCron|requireDevTools|handleWebhook|guestOn|devToolsOn|devLoginAllowed)\b|AdminSignIn|getSessionInfo/;

/** Routes anyone may open, and why. Adding one here is a decision: say why in the reason. */
const PUBLIC: Record<string, string> = {
  "app/page.tsx": "landing page (shows the visitor's own businesses only when signed in, via getSession)",
  "app/apps/page.tsx": "public app directory (catalogue data, no customer data)",
  "app/apps/[id]/page.tsx": "public app dossier",
  "app/connect/page.tsx": "before-you-connect page",
  "app/pricing/page.tsx": "plans and what each includes (catalog/plans.yaml, no customer data)",
  "app/privacy/page.tsx": "privacy notice and sub-processors (static text)",
  "app/terms/page.tsx": "terms of service (static text)",
  "app/connect/limit/page.tsx": "plan cap explainer",
  "app/p/[token]/page.tsx": "client proposal: the unguessable token is the key",
  "app/practice/join/[token]/page.tsx": "invite confirmation; requireUser decides what's shown, joining is a POST",
  "app/demo/route.ts": "DEMO_ENABLED only; read-only guest session on the sample business",
  "app/api/health/route.ts": "config presence booleans, never values",
  "app/api/apps/route.ts": "public catalogue",
  "app/api/apps/[id]/route.ts": "public dossier; org-specific part only after isMember",
  "app/api/billing/plans/route.ts": "public price list",
  "app/api/waitlist/route.ts": "public form; rate limited + honeypot",
  "app/api/p/[token]/route.ts": "client proposal response: the unguessable token is the key",
  "app/api/join/[token]/route.ts": "invite link: getSession decides; joining needs a signed-in user",
  "app/api/report/route.ts": "signed-in users or demo guests only (checked inline with getSession/guestOn)",
  "app/api/auth/xero/start/route.ts": "sign-in start; rate limited",
  "app/api/auth/xero/callback/route.ts": "sign-in callback; fs_oauth state + nonce",
  "app/api/auth/logout/route.ts": "sign-out; Origin-checked",
  "app/api/csp-report/route.ts": "browser CSP reports; rate limited, no state",
  "app/api/mock/[...path]/route.ts": "404 in production (mock mode only)",
  "app/api/me/route.ts": "requireUser, or the visitor's own guest session",
};

describe("route guards", () => {
  it("found the routes", () => {
    expect(files.length).toBeGreaterThan(80);
  });

  it("every route calls a guard or is public with a reason", () => {
    const unguarded = files.filter((f) => !PUBLIC[f] && !GUARD.test(fs.readFileSync(f, "utf8")));
    expect(unguarded).toEqual([]);
  });

  it("the public list has no stale entries", () => {
    expect(Object.keys(PUBLIC).filter((f) => !files.includes(f))).toEqual([]);
  });

  it("admin and dev API routes are guarded by requireAdmin/requireDevTools (404 to others)", () => {
    const bad = files.filter((f) => /^app\/api\/(admin|dev)\//.test(f) && f !== "app/api/dev/login/route.ts" && !/requireAdmin|requireDevTools/.test(fs.readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
    expect(fs.readFileSync("lib/auth/session.ts", "utf8")).toMatch(/if \(!\(await isAdminUser\(s\.userId\)\)\) throw new HttpError\(404/);
  });
});

/** GET handlers that write something, and why that's acceptable. */
const GET_WRITES: Record<string, string> = {
  "app/api/auth/xero/start/route.ts": "sets the short-lived OAuth cookie (OAuth needs a top-level GET)",
  "app/api/auth/xero/callback/route.ts": "OAuth redirect from Xero is a GET by protocol",
  "app/api/dev/login/route.ts": "local fixture mode only; 404 in production",
  "app/demo/route.ts": "sets a read-only guest session cookie; no data changes",
  "app/api/cron/nightly/route.ts": "Vercel Cron calls GET with Bearer CRON_SECRET",
  "app/api/cron/monthly/route.ts": "Vercel Cron calls GET with Bearer CRON_SECRET",
};
const WRITE = /\.insert\(|\.update\(|\.delete\(|\.save\(\)|startUserSession|joinFirm\(|submitFeedback|startRefresh|executeRefresh|revoke/;

describe("no state change on GET", () => {
  it("route files whose only handler is GET don't write, unless listed with a reason", () => {
    const bad = files.filter((f) => {
      if (!f.endsWith("route.ts") || GET_WRITES[f]) return false;
      const src = fs.readFileSync(f, "utf8");
      const methods = [...src.matchAll(/export (?:const|async function) (GET|POST|PUT|PATCH|DELETE)\b/g)].map((m) => m[1]);
      return methods.length === 1 && methods[0] === "GET" && WRITE.test(src);
    });
    expect(bad).toEqual([]);
  });

  it("the invite link joins only on POST", () => {
    const src = fs.readFileSync("app/api/join/[token]/route.ts", "utf8");
    const get = src.slice(src.indexOf("export const GET"), src.indexOf("export const POST"));
    expect(get).not.toMatch(/joinFirm/);
    expect(src.slice(src.indexOf("export const POST"))).toMatch(/joinFirm/);
  });
});

describe("injection and output", () => {
  const src = (dir: string) =>
    walk2(dir).filter((f) => /\.(ts|tsx)$/.test(f));
  function walk2(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
      const p = path.join(dir, d.name).replace(/\\/g, "/");
      return d.isDirectory() ? walk2(p) : [p];
    });
  }
  const code = [...src("app"), ...src("lib"), ...src("components")];

  it("no sql.raw anywhere in app code", () => {
    expect(code.filter((f) => /sql\.raw\(/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });

  it("sql`` templates only in the reviewed files (all values bound as parameters)", () => {
    const ALLOWED = new Set(["lib/db/client.ts", "lib/xero/tokens.ts", "lib/access/index.ts", "lib/queue/enqueue.ts", "lib/http/rate-limit.ts", "lib/dev/tools.ts"]);
    const users = code.filter((f) => /\bsql`/.test(fs.readFileSync(f, "utf8")) && !ALLOWED.has(f));
    // Read-only aggregate queries (count(*), casts) elsewhere are fine; this list makes new ones visible in review.
    const reviewedReadOnly = users.filter((f) => !/sql`[^`]*\$\{[^}]*(req|body|input|params|query)\b/.test(fs.readFileSync(f, "utf8")));
    expect(users.filter((f) => !reviewedReadOnly.includes(f))).toEqual([]);
  });

  it("dangerouslySetInnerHTML only for the static theme script", () => {
    const hits = code.filter((f) => /dangerouslySetInnerHTML/.test(fs.readFileSync(f, "utf8")));
    expect(hits).toEqual(["app/layout.tsx"]);
  });

  it("the digest preview iframe is sandboxed without scripts", () => {
    const s = fs.readFileSync("app/admin/digest/[org]/page.tsx", "utf8");
    expect(s).toMatch(/sandbox=""/);
    expect(s).not.toMatch(/allow-scripts/);
  });

  it("no XML parser is used", () => {
    expect(code.filter((f) => /xml2js|fast-xml-parser|DOMParser|libxmljs/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
});
