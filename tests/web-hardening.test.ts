/**
 * SECURITY-BUILD §2.1–2.4: headers + CSP, the Origin check in proxy.ts, unknown keys refused, token-bucket rate
 * limits with 429 + Retry-After, the waitlist honeypot, CSP reports logged without query strings.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { NextRequest } from "next/server";

process.env.APP_URL = "https://app.example.test";
process.env.SESSION_SECRET = "s".repeat(40);
process.env.IP_HASH_SALT = "salt-for-tests";

const { freshDb } = await import("./helpers/db");
const { resetEnv } = await import("@/lib/env");
const { buildCsp, cspHeaderName, STATIC_HEADERS, HSTS } = await import("@/lib/http/csp");
const { proxy, config } = await import("@/proxy");
const { body, handle, HttpError } = await import("@/lib/api");
const RL = await import("@/lib/http/rate-limit");
const { log } = await import("@/lib/log");

let close: () => Promise<void>;
beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
});
afterAll(() => close());

const req = (path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) =>
  new NextRequest(new URL(path, "https://app.example.test"), init);

describe("headers and CSP (§2.1)", () => {
  it("static headers cover HSTS (2 years, subdomains, no preload yet), nosniff, referrer, permissions, COOP, XFO", () => {
    const h = Object.fromEntries(STATIC_HEADERS.map((x) => [x.key, x.value]));
    expect(h["Strict-Transport-Security"]).toBe(HSTS);
    expect(HSTS).toMatch(/max-age=63072000; includeSubDomains$/);
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toMatch(/camera=\(\).*microphone=\(\).*geolocation=\(\)/);
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(h["X-Frame-Options"]).toBe("DENY");
  });

  it("the CSP has a nonce, no unsafe-inline scripts, no eval in production, and locks framing and base", () => {
    const p = buildCsp("abc123");
    expect(p).toMatch(/script-src 'self' 'nonce-abc123' 'strict-dynamic'(;|$)/);
    expect(p).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(p).not.toMatch(/unsafe-eval/);
    expect(p).toMatch(/frame-ancestors 'none'/);
    expect(p).toMatch(/base-uri 'none'/);
    expect(p).toMatch(/object-src 'none'/);
    expect(p).toMatch(/form-action 'self' https:\/\/login\.xero\.com/);
    expect(p).toMatch(/report-uri \/api\/csp-report/);
    expect(p).toMatch(/upgrade-insecure-requests$/);
    expect(buildCsp("n", { dev: true })).toMatch(/'unsafe-eval'/);
  });

  it("report-only until CSP_ENFORCE=true", () => {
    expect(cspHeaderName(false)).toBe("Content-Security-Policy-Report-Only");
    expect(cspHeaderName(true)).toBe("Content-Security-Policy");
  });

  it("pages get a fresh nonce per request, in the header and passed to the render", () => {
    const a = proxy(req("/app/x"));
    const b = proxy(req("/app/x"));
    const ha = a.headers.get("content-security-policy-report-only")!;
    const hb = b.headers.get("content-security-policy-report-only")!;
    expect(ha).toMatch(/'nonce-[A-Za-z0-9+/=]{20,}'/);
    expect(ha).not.toBe(hb);
    expect(a.headers.get("x-middleware-request-x-nonce")).toBe(ha.match(/'nonce-([^']+)'/)![1]);
  });

  it("enforces when CSP_ENFORCE=true", () => {
    process.env.CSP_ENFORCE = "true";
    try {
      expect(proxy(req("/")).headers.get("content-security-policy")).toMatch(/nonce-/);
    } finally {
      delete process.env.CSP_ENFORCE;
    }
  });

  it("no X-Powered-By; static headers on every path", async () => {
    const cfg = (await import("@/next.config")).default;
    expect(cfg.poweredByHeader).toBe(false);
    const h = await cfg.headers!();
    expect(h[0]!.source).toBe("/:path*");
  });

  it("the theme script carries the nonce; it's the only inline script", async () => {
    const fs = await import("node:fs");
    expect(fs.readFileSync("app/layout.tsx", "utf8")).toMatch(/<script nonce=\{nonce\} dangerouslySetInnerHTML=\{\{ __html: THEME_SCRIPT \}\} \/>/);
  });
});

describe("Origin check (§2.2)", () => {
  const post = (path: string, headers: Record<string, string>) => proxy(req(path, { method: "POST", headers }));

  it("refuses cross-site writes to /api with 403", async () => {
    for (const h of <Record<string, string>[]>[{ origin: "https://evil.example" }, { referer: "https://evil.example/x" }, {}, { origin: "null" }, { origin: "https://app.example.test.evil.example" }]) {
      const r = post("/api/orgs/x/refresh", h);
      expect(r.status).toBe(403);
      expect((await r.json()).code).toBe("FORBIDDEN");
    }
    for (const m of ["PUT", "PATCH", "DELETE"]) expect(proxy(req("/api/me", { method: m, headers: { origin: "https://evil.example" } })).status).toBe(403);
  });

  it("lets same-origin writes through, by Origin or (when absent) Referer", () => {
    expect(post("/api/waitlist", { origin: "https://app.example.test" }).status).toBe(200);
    expect(post("/api/waitlist", { referer: "https://app.example.test/" }).status).toBe(200);
  });

  it("GETs aren't checked; Stripe webhook, cron and CSP reports are exempt", () => {
    expect(proxy(req("/api/me", { headers: { origin: "https://evil.example" } })).status).toBe(200);
    for (const p of ["/api/stripe/webhook", "/api/cron/nightly", "/api/csp-report"]) expect(post(p, { origin: "https://evil.example" }).status).toBe(200);
    expect(post("/api/stripe/webhook/x", {}).status).toBe(403);
    expect(post("/api/cron/../me", {}).status).toBe(403);
  });

  it("the API matcher can't be skipped with a prefetch header", () => {
    expect(config.matcher[0]).toBe("/api/:path*");
  });
});

describe("unknown keys refused (§2.3)", () => {
  const call = (schema: z.ZodType, json: unknown) =>
    handle(async (r: Request) => body(r, schema))(new Request("https://app.example.test/api/x", { method: "POST", body: JSON.stringify(json) }));

  it("plain objects, intersections and transforms", async () => {
    const A = z.object({ a: z.string() });
    expect((await call(A, { a: "x" })).status).toBe(200);
    const bad = await call(A, { a: "x", isAdmin: true });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(await bad.json())).toMatch(/isAdmin/);
    expect((await call(A.and(z.object({ b: z.number() })), { a: "x", b: 1, c: 2 })).status).toBe(400);
    expect((await call(A.transform((x) => x), { a: "x", z: 1 })).status).toBe(400);
    expect((await call(A.and(z.object({ b: z.number() })), { a: "x", b: 1 })).status).toBe(200);
  });

  it("records still accept any key", async () => {
    expect((await call(z.record(z.string(), z.string()), { anything: "x" })).status).toBe(200);
  });
});

describe("rate limits (§2.4)", () => {
  it("a bucket allows its burst, then refuses with seconds to wait, then refills", async () => {
    const t0 = new Date("2026-12-10T10:00:00Z");
    for (let i = 0; i < 10; i++) expect((await RL.take("auth", "t1", t0)).ok).toBe(true);
    const over = await RL.take("auth", "t1", t0);
    expect(over).toEqual({ ok: false, retryAfter: expect.any(Number) });
    if (!over.ok) expect(over.retryAfter).toBeGreaterThan(0);
    expect((await RL.take("auth", "t1", new Date(t0.getTime() + 30_000))).ok).toBe(true);
    expect((await RL.take("auth", "other", t0)).ok).toBe(true);
  });

  it("concurrent requests can't overspend", async () => {
    const t = new Date("2026-12-10T11:00:00Z");
    const r = await Promise.all(Array.from({ length: 20 }, () => RL.take("waitlist", "burst", t)));
    expect(r.filter((x) => x.ok).length).toBe(5);
  });

  it("429 with Retry-After through handle()", async () => {
    const h = handle(async (r: Request) => {
      void r;
      throw new RL.RateLimitError(42);
    });
    const res = await h(new Request("https://app.example.test/api/x"));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect((await res.json()).code).toBe("RATE_LIMITED");
  });

  it("keys IPs by HMAC, never raw", () => {
    const k = RL.ipKey(new Request("https://x", { headers: { "x-forwarded-for": "203.0.113.9" } }));
    expect(k).toMatch(/^[0-9a-f]{32}$/);
    expect(k).not.toContain("203.0.113.9");
  });

  it("auth limits are audit-logged", async () => {
    const r = new Request("https://app.example.test/api/auth/xero/start", { headers: { "x-forwarded-for": "198.51.100.1" } });
    const who = RL.ipKey(r);
    let err: unknown;
    for (let i = 0; i < 12 && !err; i++) await RL.rateLimit("auth", who, r).catch((e) => (err = e));
    expect(err).toBeInstanceOf(HttpError);
    const { adminDb } = await import("@/lib/db/client");
    const { auditLog } = await import("@/db/schema");
    const rows = await (await adminDb()).select().from(auditLog);
    expect(rows.some((x) => x.action === "auth.rate_limited")).toBe(true);
  });

  it("idle buckets are purged after a day", async () => {
    const n = await RL.purgeRateLimits(new Date(Date.now() + 400 * 86_400_000));
    expect(n).toBeGreaterThan(0);
  });

  it("limits are applied where SECURITY-BUILD §2.4 says", async () => {
    const fs = await import("node:fs");
    const has = (f: string, b: string) => expect(fs.readFileSync(f, "utf8")).toMatch(new RegExp(`rateLimit\\("${b}"`));
    has("app/api/auth/xero/start/route.ts", "auth");
    has("app/api/auth/xero/callback/route.ts", "auth");
    has("app/api/waitlist/route.ts", "waitlist");
    has("app/api/report/route.ts", "report");
    has("app/api/flags/[id]/feedback/route.ts", "feedback");
    has("app/api/orgs/[org]/refresh/route.ts", "refresh");
    has("lib/rank/v2/dev.ts", "dev");
    has("app/api/csp-report/route.ts", "csp");
  });
});

describe("waitlist honeypot and CSP reports", () => {
  it("a filled honeypot gets ok and nothing is stored", async () => {
    const { POST } = await import("@/app/api/waitlist/route");
    const { adminDb } = await import("@/lib/db/client");
    const { waitlist } = await import("@/db/schema");
    const before = (await (await adminDb()).select().from(waitlist)).length;
    const res = await POST(
      new Request("https://app.example.test/api/waitlist", {
        method: "POST",
        headers: { "x-forwarded-for": "192.0.2.50" },
        body: JSON.stringify({ email: "bot@example.test", name: "B", company: "C", role: "other", industry: "other", consent: true, website: "http://spam" }),
      }),
    );
    expect(res.status).toBe(200);
    expect((await (await adminDb()).select().from(waitlist)).length).toBe(before);
  });

  it("CSP reports log directive and bare URLs only, always 204", async () => {
    const { POST } = await import("@/app/api/csp-report/route");
    const spy = vi.spyOn(log, "warn");
    const r = await POST(
      new Request("https://app.example.test/api/csp-report", {
        method: "POST",
        headers: { "x-forwarded-for": "192.0.2.60" },
        body: JSON.stringify({ "csp-report": { "document-uri": "https://app.example.test/app/1?code=SECRET", "blocked-uri": "https://evil.example/x.js?token=T", "effective-directive": "script-src-elem" } }),
      }),
    );
    expect(r.status).toBe(204);
    const logged = JSON.stringify(spy.mock.calls);
    expect(logged).toMatch(/script-src-elem/);
    expect(logged).toMatch(/https:\/\/evil\.example\/x\.js/);
    expect(logged).not.toMatch(/SECRET|token=T/);
    const junk = await POST(new Request("https://app.example.test/api/csp-report", { method: "POST", headers: { "x-forwarded-for": "192.0.2.61" }, body: "not json" }));
    expect(junk.status).toBe(204);
    spy.mockRestore();
  });
});
