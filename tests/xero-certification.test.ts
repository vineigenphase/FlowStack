/**
 * SECURITY-BUILD §7 (Xero certification readiness): plain error messages, connection states behind the reconnect
 * banner, official buttons in one place, read-only scopes each justified, and naming.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

process.env.SESSION_SECRET = "s".repeat(40);
process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 3).toString("base64");

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { XeroHttpError, XeroLimitError } = await import("@/lib/xero/client");
const { TokenError } = await import("@/lib/xero/oauth");
const { XERO_MESSAGES, xeroErrorKey } = await import("@/lib/xero/errors");
const { errorText } = await import("@/lib/sync/error-text");
const { connectionState } = await import("@/lib/xero/connection-state");

describe("Xero errors → plain messages", () => {
  const cases: [unknown, keyof typeof XERO_MESSAGES][] = [
    [new TokenError(400, "invalid_grant"), "reconnect"],
    [new TokenError(503, "server_error"), "xeroDown"],
    [new Error("No active Xero connection for this org"), "noConnection"],
    [new XeroHttpError(401, "pl", "{\"Detail\":\"AuthenticationUnsuccessful\"}"), "reconnect"],
    [new XeroHttpError(403, "bs-close", "forbidden"), "forbidden"],
    [new XeroHttpError(404, "organisation", "not found"), "notFound"],
    [new XeroHttpError(429, "invoices", "slow down"), "rateLimit"],
    [new XeroLimitError("invoices", "day", 40_000), "dayLimit"],
    [new XeroLimitError("invoices", "minute", 120), "rateLimit"],
    [new XeroHttpError(503, "tb", "<html>maintenance</html>"), "xeroDown"],
    [new XeroHttpError(400, "pl", "ValidationException: bad date"), "badRequest"],
    [new TypeError("fetch failed"), "network"],
    [Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }), "network"],
  ];

  it.each(cases)("%s", (e, key) => {
    expect(xeroErrorKey(e)).toBe(key);
    expect(errorText(e)).toBe(XERO_MESSAGES[key]);
  });

  it("never stores Xero's raw response", () => {
    const raw = new XeroHttpError(400, "pl", '{"Message":"secret detail from Xero","Elements":[{"Total":1234.56}]}');
    expect(errorText(raw)).not.toMatch(/secret detail|1234/);
  });

  it("leaves non-Xero errors to the usual text", () => {
    expect(xeroErrorKey(new Error("boom"))).toBeNull();
    expect(errorText(new Error("boom"))).toBe("boom");
  });

  it("every message is plain: no status codes, endpoints or jargon", () => {
    for (const m of Object.values(XERO_MESSAGES)) expect(m).not.toMatch(/\b\d{3}\b|invalid_grant|token|endpoint|HTTP|API/i);
  });
});

describe("connectionState (reconnect banner)", () => {
  let close: () => Promise<void>;
  const org = async (status?: "active" | "error" | "revoked") => {
    const db = await adminDb();
    const [o] = await db.insert(T.orgs).values({ name: "B" }).returning();
    if (status) await db.insert(T.xeroConnections).values({ orgId: o!.id, tenantId: crypto.randomUUID(), grantKey: crypto.randomUUID(), status, disconnectedAt: status === "active" ? null : new Date("2026-12-01T00:00:00Z") });
    return o!.id;
  };
  beforeAll(async () => {
    resetEnv();
    close = (await freshDb()).close;
  });
  afterAll(() => close());

  it("active, lost (disconnected in Xero or 60 days unused), disconnected here, never connected", async () => {
    expect((await connectionState(await org("active"))).state).toBe("active");
    expect(await connectionState(await org("error"))).toMatchObject({ state: "lost", since: new Date("2026-12-01T00:00:00Z") });
    expect((await connectionState(await org("revoked"))).state).toBe("disconnected");
    expect((await connectionState(await org())).state).toBe("none");
  });

  it("an active connection wins over an older dead one (reconnected)", async () => {
    const id = await org("error");
    await (await adminDb()).insert(T.xeroConnections).values({ orgId: id, tenantId: crypto.randomUUID(), grantKey: "g", status: "active" });
    expect((await connectionState(id)).state).toBe("active");
  });
});

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name).replace(/\\/g, "/");
    return d.isDirectory() ? walk(p) : /\.tsx$/.test(p) ? [p] : [];
  });
}

describe("branding", () => {
  it("Xero sign-in and connect buttons come only from components/xero-button.tsx", () => {
    const bad = [...walk("app"), ...walk("components")]
      .filter((f) => f !== "components/xero-button.tsx")
      .filter((f) => /<(a|button)[^>]*>\s*(Sign in with Xero|Connect (to )?Xero)\s*<\//.test(fs.readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });

  it("our product name doesn't use Xero", () => {
    const title = /metadata = \{ title: "([^"]+)"/.exec(fs.readFileSync("app/layout.tsx", "utf8"))?.[1];
    expect(title).toBe("FlowStack");
    expect(JSON.parse(fs.readFileSync("package.json", "utf8")).name).not.toMatch(/xero/i);
  });
});

describe("scopes", () => {
  const scopes = /XERO_SCOPES="([^"]+)"/.exec(fs.readFileSync(".env.example", "utf8"))![1]!.split(/\s+/);

  it("are read-only (plus sign-in and offline_access)", () => {
    for (const s of scopes) expect(["openid", "profile", "email", "offline_access"].includes(s) || s.endsWith(".read"), s).toBe(true);
  });

  it("each one is justified in docs/security/xero-certification.md", () => {
    const doc = fs.readFileSync("docs/security/xero-certification.md", "utf8");
    for (const s of scopes) expect(doc, s).toContain(`| \`${s}\` |`);
  });
});

describe("evidence pack", () => {
  it("has the certification evidence and the S1–S10 answers", () => {
    const answers = fs.readFileSync("docs/security/xero-assessment-answers.md", "utf8");
    for (let i = 1; i <= 10; i++) expect(answers).toMatch(new RegExp(`^## S${i}\\b`, "m"));
  });
});
