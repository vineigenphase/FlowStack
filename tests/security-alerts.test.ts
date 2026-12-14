/** SECURITY-BUILD §5.3: alert thresholds, one alert per key + subject an hour, and the nightly summary. */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";

process.env.SESSION_SECRET = "s".repeat(40);

const { freshDb } = await import("./helpers/db");
const { adminDb } = await import("@/lib/db/client");
const T = await import("@/db/schema");
const { resetEnv } = await import("@/lib/env");
const { audit } = await import("@/lib/audit");
const { handle } = await import("@/lib/api");
const A = await import("@/lib/security/alerts");
const { nightlySecurity, summaryText } = await import("@/lib/security/summary");

let close: () => Promise<void>;
beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
});
afterAll(() => close());

async function clearLog() {
  const db = await adminDb();
  await db.execute(sql`alter table audit_log disable trigger audit_log_no_truncate`);
  await db.execute(sql`truncate audit_log`);
  await db.execute(sql`alter table audit_log enable trigger audit_log_no_truncate`);
  await db.delete(T.reviewQueue);
}
beforeEach(clearLog);

const alerts = async (key?: string) =>
  (await (await adminDb()).select().from(T.auditLog).where(eq(T.auditLog.action, "security.alert"))).filter(
    (r) => !key || (r.target as { alert?: string }).alert === key,
  );

const failSignIn = (ip_hash: string) => audit({ actor: "anonymous", action: "auth.sign_in", outcome: "failure", reason: "state_mismatch", detail: { ip_hash } });

describe("thresholds", () => {
  it("10 failed sign-ins from one IP in 10 minutes alert once", async () => {
    for (let i = 0; i < 9; i++) await failSignIn("ip-a");
    expect(await A.checkSignInFailures("ip-a")).toBe(false);
    await failSignIn("ip-a");
    expect(await A.checkSignInFailures("ip-a")).toBe(true);
    await failSignIn("ip-a");
    expect(await A.checkSignInFailures("ip-a")).toBe(false); // de-duplicated for an hour
    // Another IP has its own count.
    await failSignIn("ip-b");
    expect(await A.checkSignInFailures("ip-b")).toBe(false);
    expect(await alerts("signin_failures")).toHaveLength(1);
  });

  it("no IP hash (no salt configured) never alerts", async () => {
    expect(await A.checkSignInFailures(null)).toBe(false);
  });

  it("5 invalid_grant in an hour alert", async () => {
    for (let i = 0; i < 4; i++) await audit({ actor: "system", action: "xero.token_refresh_failed", outcome: "failure", reason: "invalid_grant" });
    expect(await A.checkInvalidGrantSpike()).toBe(false);
    await audit({ actor: "system", action: "xero.token_refresh_failed", outcome: "failure", reason: "invalid_grant" });
    expect(await A.checkInvalidGrantSpike()).toBe(true);
  });

  it("an hour later the same alert can fire again", async () => {
    expect(await A.raiseAlert("auth_rate_limited", "/api/auth/xero/callback")).toBe(true);
    expect(await A.raiseAlert("auth_rate_limited", "/api/auth/xero/callback")).toBe(false);
    expect(await A.raiseAlert("auth_rate_limited", "/api/auth/xero/start")).toBe(true);
    expect(await A.raiseAlert("auth_rate_limited", "/api/auth/xero/callback", {}, new Date(Date.now() + 61 * 60_000))).toBe(true);
  });
});

describe("admin sign-in country", () => {
  const signIn = (userId: string, country: string) => audit({ actor: userId, action: "auth.sign_in", outcome: "success", detail: { country } });
  it("the first country is the baseline; a new one alerts once; a known one doesn't", async () => {
    const u = crypto.randomUUID();
    await signIn(u, "GB");
    expect(await A.checkAdminCountry(u, "GB")).toBe(false);
    await signIn(u, "GB");
    expect(await A.checkAdminCountry(u, "GB")).toBe(false);
    await signIn(u, "FR");
    expect(await A.checkAdminCountry(u, "FR")).toBe(true);
    await signIn(u, "FR");
    expect(await A.checkAdminCountry(u, "FR")).toBe(false);
    expect(await A.checkAdminCountry(u, null)).toBe(false);
  });
  it("reads Vercel's header, two capital letters only", () => {
    expect(A.countryOf(new Request("https://x.test", { headers: { "x-vercel-ip-country": "GB" } }))).toBe("GB");
    expect(A.countryOf(new Request("https://x.test", { headers: { "x-vercel-ip-country": "<b>" } }))).toBeNull();
    expect(A.countryOf(undefined)).toBeNull();
  });
});

describe("auth 5xx", () => {
  it("a crash on an auth route alerts; elsewhere it doesn't", async () => {
    // handle() reads the route from its first argument, the Request.
    const boom = handle(async (req: Request) => {
      throw new Error(`boom ${req.method}`);
    });
    expect((await boom(new Request("https://x.test/api/auth/xero/callback"))).status).toBe(500);
    expect((await boom(new Request("https://x.test/api/orgs/1/settings"))).status).toBe(500);
    const rows = await alerts("auth_5xx");
    expect(rows.map((r) => (r.target as { subject: string }).subject)).toEqual(["/api/auth/xero/callback"]);
  });
});

describe("nightly summary", () => {
  it("queues one item a day with counts; high priority when something alerted", async () => {
    await audit({ actor: "u", action: "auth.sign_in", outcome: "success" });
    await failSignIn("ip-z");
    const quiet = await nightlySecurity();
    expect(quiet.chain.ok).toBe(true);
    let [item] = await (await adminDb()).select().from(T.reviewQueue).where(eq(T.reviewQueue.kind, "security_summary"));
    expect(item).toMatchObject({ priority: "normal", status: "open" });
    expect(item!.reason).toMatch(/1 sign-ins, 1 failed/);
    expect(item!.reason).not.toMatch(/ip-z/);

    await A.raiseAlert("auth_5xx", "/api/auth/x");
    await (await adminDb()).delete(T.reviewQueue);
    await nightlySecurity();
    [item] = await (await adminDb()).select().from(T.reviewQueue).where(eq(T.reviewQueue.kind, "security_summary"));
    expect(item).toMatchObject({ priority: "high" });
    expect(item!.reason).toMatch(/auth_5xx ×1/);
  });

  it("a broken chain alerts and says so", async () => {
    await audit({ actor: "system", action: "a" });
    await audit({ actor: "system", action: "b" });
    const db = await adminDb();
    await db.execute(sql`alter table audit_log disable trigger audit_log_no_edit`);
    await db.execute(sql`update audit_log set action = 'changed' where seq = 1`);
    await db.execute(sql`alter table audit_log enable trigger audit_log_no_edit`);
    const s = await nightlySecurity();
    expect(s.chain.ok).toBe(false);
    expect(summaryText(s)).toMatch(/AUDIT CHAIN BROKEN/);
    expect(await alerts("audit_chain_broken")).toHaveLength(1);
  });
});
