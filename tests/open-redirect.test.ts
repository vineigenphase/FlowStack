/**
 * Hotfix 10 Dec 2026 (SECURITY-BUILD §1.2): return addresses after sign-in can't leave the site, fs_oauth is single-use,
 * and Xero errors go to /connect with an allowlisted code.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const APP = "https://flowstack.example";
const BS = "\\";

const oauth = { state: "", verifier: "", nonce: "", invite: undefined as string | undefined, next: undefined as string | undefined, destroyed: 0 };
const connect = vi.fn();

vi.mock("@/lib/auth/session", () => ({
  getOAuthState: async () => ({
    get state() { return oauth.state; },
    get verifier() { return oauth.verifier; },
    get nonce() { return oauth.nonce; },
    get invite() { return oauth.invite; },
    get next() { return oauth.next; },
    destroy: () => { oauth.destroyed++; },
  }),
  startUserSession: async () => ({ id: "sess-1" }),
}));
vi.mock("@/lib/auth/connect", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/connect")>()),
  completeConnect: (...a: unknown[]) => connect(...a),
}));
const audited: { action: string; outcome?: string; reason?: string }[] = [];
vi.mock("@/lib/audit", () => ({
  audit: async (e: { action: string; outcome?: string; reason?: string }) => void audited.push(e),
  ipHash: () => null,
  clientIp: () => null,
}));
// No database here: the security alert checks (SECURITY-BUILD §5.3) are tested in security-alerts.test.ts.
vi.mock("@/lib/security/alerts", () => ({ checkSignInFailures: async () => false, checkAdminCountry: async () => false, countryOf: () => null }));
vi.mock("@/lib/http/rate-limit", () => ({ rateLimit: async () => {}, ipKey: () => "ip" }));
vi.mock("@/lib/sync/refresh", () => ({ startRefresh: async () => ({ id: "run-1" }), executeRefresh: async () => {} }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));

process.env.APP_URL = APP;
const { resetEnv } = await import("@/lib/env");
resetEnv();
const { safeNext, sameOrigin } = await import("@/lib/ui/signin");
const { GET } = await import("@/app/api/auth/xero/callback/route");

const BAD = [
  "//evil.com",
  "/" + BS + "evil.com",
  BS + BS + "evil.com",
  "/\t/evil.com",
  "/\n/evil.com",
  "/\r/evil.com",
  "/\t" + BS + "evil.com",
  "/%09/evil.com",
  "/%0a/evil.com",
  "/%0D/evil.com",
  "/%5c/evil.com",
  "/%5Cevil.com",
  "/%2F/evil.com",
  "/%2f%2fevil.com",
  "/%252F%252Fevil.com",
  "/%2509/evil.com",
  "/%255c/evil.com",
  "/%00/evil.com",
  "/%7f/evil.com",
  "/ /evil.com",
  "/ /evil.com",
  "/ /evil.com",
  "https://evil.com",
  "https:evil.com",
  "javascript:alert(1)",
  "evil.com",
  "/%E0%A4%A",
  "",
  null,
  undefined,
  "/" + "a".repeat(300),
];

describe("safeNext", () => {
  it.each(BAD.map((b) => [JSON.stringify(b), b]))("drops %s", (_label, bad) => {
    expect(safeNext(bad as string | null | undefined, APP)).toBeUndefined();
  });

  it("keeps ordinary same-site paths", () => {
    for (const ok of ["/", "/admin/links", "/admin/debug/abc?x=1", "/app/11d14a1f-0000-0000-0000-000000000000/lines/rent", "/apps?q=dext&page=2"]) {
      expect(safeNext(ok, APP)).toBe(ok);
    }
  });

  it("whatever it keeps resolves to APP_URL's origin", () => {
    for (const b of BAD) {
      const s = safeNext(b as string | null | undefined, APP);
      if (s) expect(new URL(s, APP).origin).toBe(APP);
    }
  });

  it("sameOrigin catches what the URL parser turns into another host", () => {
    expect(sameOrigin("/\t/evil.com", APP)).toBe(false);
    expect(sameOrigin("/ok", APP)).toBe(true);
  });
});

function callback(qs: string) {
  return GET(new Request(`${APP}/api/auth/xero/callback?${qs}`) as never);
}
const loc = (r: Response) => r.headers.get("location");

describe("Xero callback", () => {
  beforeEach(() => {
    Object.assign(oauth, { state: "s".repeat(22), verifier: "v".repeat(43), nonce: "n".repeat(22), invite: undefined, next: undefined, destroyed: 0 });
    audited.length = 0;
    connect.mockReset();
    connect.mockResolvedValue({ user: { id: "u1", email: "a@b.co", isAdmin: false }, orgIds: ["o1"], created: [], capped: [] });
  });

  it("sends Xero errors to /connect with an allowlisted code, never Xero's text, and clears fs_oauth", async () => {
    const r = await callback("error=access_denied&error_description=%3Cscript%3E");
    expect(r.status).toBe(302);
    expect(loc(r)).toBe(`${APP}/connect?error=access_denied`);
    expect(oauth.destroyed).toBe(1);
    const r2 = await callback("error=%3Cimg%20src%3Dx%3E");
    expect(loc(r2)).toBe(`${APP}/connect?error=xero_error`);
  });

  it("state mismatch or missing cookie → 302 to /connect?error=expired, fs_oauth cleared", async () => {
    const r = await callback(`code=c&state=${"x".repeat(22)}`);
    expect([r.status, loc(r)]).toEqual([302, `${APP}/connect?error=expired`]);
    expect(oauth.destroyed).toBe(1);
    oauth.state = "";
    const r2 = await callback(`code=c&state=${"s".repeat(22)}`);
    expect(loc(r2)).toBe(`${APP}/connect?error=expired`);
    expect(connect).not.toHaveBeenCalled();
    expect(audited.map((a) => a.reason)).toEqual(["state_mismatch", "oauth_cookie_missing"]);
  });

  it("passes the stored nonce to the id_token check and audits a successful sign-in", async () => {
    await callback(`code=c&state=${"s".repeat(22)}`);
    expect(connect.mock.calls[0]![3]).toBe("n".repeat(22));
    expect(audited).toEqual([expect.objectContaining({ action: "auth.sign_in", outcome: "success" })]);
  });

  it("an account conflict is refused, audit-logged and sent to /connect", async () => {
    const { IdentityConflictError } = await import("@/lib/auth/connect");
    connect.mockRejectedValueOnce(new IdentityConflictError("xero_user_id_mismatch"));
    const r = await callback(`code=c&state=${"s".repeat(22)}`);
    expect(loc(r)).toBe(`${APP}/connect?error=account_conflict`);
    expect(audited[0]).toMatchObject({ outcome: "failure", reason: "xero_user_id_mismatch" });
  });

  it("clears fs_oauth on success too", async () => {
    const r = await callback(`code=c&state=${"s".repeat(22)}`);
    expect(r.status).toBe(302);
    expect(oauth.destroyed).toBe(1);
    expect(loc(r)).toBe(`${APP}/app/o1`);
  });

  it.each([["/\t/evil.com"], ["//evil.com"], ["/%5c/evil.com"], ["https://evil.com"]])(
    "a bad next stored in an old cookie (%s) is ignored",
    async (next) => {
      oauth.next = next;
      const r = await callback(`code=c&state=${"s".repeat(22)}`);
      expect(new URL(loc(r)!).origin).toBe(APP);
      expect(loc(r)).toBe(`${APP}/app/o1`);
    },
  );

  it("a good next is honoured; /admin only for admins", async () => {
    oauth.next = "/apps?q=dext";
    expect(loc(await callback(`code=c&state=${"s".repeat(22)}`))).toBe(`${APP}/apps?q=dext`);
    oauth.next = "/admin/queue";
    expect(loc(await callback(`code=c&state=${"s".repeat(22)}`))).toBe(`${APP}/app/o1`);
  });
});
