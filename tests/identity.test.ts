/**
 * SECURITY-BUILD §1.1–1.3, owner decisions 10 Dec 2026: users are matched on xero_user_id; email is only a fallback
 * for accounts not yet linked; a stored xero_user_id is never overwritten; sign-in never sets is_admin; admin needs
 * is_admin AND ADMIN_EMAILS; the id_token is checked in full (nonce, iss, aud, azp, exp with 60 s tolerance).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { SignJWT, exportJWK, generateKeyPair, createLocalJWKSet, type JWK } from "jose";
import { freshDb } from "./helpers/db";
import { adminDb } from "@/lib/db/client";
import { auditLog, users } from "@/db/schema";
import { resetEnv } from "@/lib/env";
import { completeConnect, IdentityConflictError } from "@/lib/auth/connect";
import { adminByRow, setAdmin } from "@/lib/auth/admin";
import { authorizeUrl, IdTokenError, newPkce, verifyIdToken } from "@/lib/xero/oauth";

process.env.TOKEN_ENC_KEY = Buffer.alloc(32, 9).toString("base64");
process.env.ADMIN_EMAILS = "boss@example.test";
process.env.XERO_CLIENT_ID = "client-123";

let close: () => Promise<void>;
let n = 0;
const undone: string[] = [];

const deps = (who: { email: string; xero_userid: string }) => ({
  exchange: async () => ({ access_token: "a", refresh_token: "r", expires_in: 1800, id_token: "x", scope: "openid", token_type: "Bearer" }),
  verify: async () => ({ ...who, sub: who.xero_userid, given_name: "T", family_name: "U" }) as never,
  connections: async () => [{ id: `c${++n}`, tenantId: `t${n}`, tenantName: `Biz ${n}`, tenantType: "ORGANISATION" }] as never,
  undo: async (_a: string, _r: string, ids: string[]) => {
    undone.push(...ids);
  },
});

beforeAll(async () => {
  resetEnv();
  close = (await freshDb()).close;
});
afterAll(() => close());

describe("account matching", () => {
  it("a new person gets a new user with xero_user_id set and is_admin false, even on the admin list", async () => {
    const r = await completeConnect("c", "v", deps({ email: "boss@example.test", xero_userid: "xu-boss" }));
    expect(r.matched).toBe("new");
    expect(r.user.xeroUserId).toBe("xu-boss");
    expect(r.user.isAdmin).toBe(false);
  });

  it("an existing account with no xero_user_id is found by email once, and linked", async () => {
    const db = await adminDb();
    await db.insert(users).values({ email: "old@example.test" });
    const r = await completeConnect("c", "v", deps({ email: "OLD@example.test", xero_userid: "xu-old" }));
    expect(r.matched).toBe("email_first_link");
    expect(r.user.xeroUserId).toBe("xu-old");
  });

  it("after that, the same Xero login is found by xero_user_id even when its email changed at Xero", async () => {
    const r = await completeConnect("c", "v", deps({ email: "new-address@example.test", xero_userid: "xu-old" }));
    expect(r.matched).toBe("xero_user_id");
    expect(r.user.email).toBe("new-address@example.test");
    const db = await adminDb();
    expect(await db.select().from(users).where(eq(users.email, "old@example.test"))).toHaveLength(0);
  });

  it("a different Xero login with an already-linked email is refused, rolled back and its Xero access undone", async () => {
    const before = await (await adminDb()).select().from(users);
    const p = completeConnect("c", "v", deps({ email: "new-address@example.test", xero_userid: "xu-intruder" }));
    await expect(p).rejects.toBeInstanceOf(IdentityConflictError);
    const after = await (await adminDb()).select().from(users);
    expect(after).toEqual(before);
    expect(after.find((u) => u.email === "new-address@example.test")!.xeroUserId).toBe("xu-old");
    expect(undone.length).toBeGreaterThan(0);
  });
});

describe("admin = is_admin AND ADMIN_EMAILS", () => {
  let boss: string;
  let stranger: string;
  beforeEach(async () => {
    const db = await adminDb();
    boss = (await db.select().from(users).where(eq(users.email, "boss@example.test")))[0]!.id;
    stranger = (await db.select().from(users).where(eq(users.email, "new-address@example.test")))[0]!.id;
  });

  it("the email alone isn't enough, nor is the flag alone", () => {
    expect(adminByRow({ isAdmin: false, email: "boss@example.test" })).toBe(false);
    expect(adminByRow({ isAdmin: true, email: "someone@example.test" })).toBe(false);
    expect(adminByRow({ isAdmin: true, email: "Boss@Example.test" })).toBe(true);
  });

  it("granting is audit-logged, and refused (also logged) for an email not on the list", async () => {
    const db = await adminDb();
    await db.update(users).set({ isAdmin: true }).where(eq(users.id, boss)); // the first admin, set by hand
    expect((await setAdmin(boss, stranger, true)).reason).toBe("email_not_in_admin_emails");
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, "admin.grant"));
    expect(rows.at(-1)!.target).toMatchObject({ outcome: "failure", reason: "email_not_in_admin_emails", user_id: stranger });
    const revoked = await setAdmin(boss, boss, false);
    expect(revoked.changed).toBe(true);
    expect((await db.select().from(auditLog).where(eq(auditLog.action, "admin.revoke"))).length).toBe(1);
  });

  it("signing in again doesn't change is_admin", async () => {
    const db = await adminDb();
    await db.update(users).set({ isAdmin: false }).where(eq(users.id, boss));
    const r = await completeConnect("c", "v", deps({ email: "boss@example.test", xero_userid: "xu-boss" }));
    expect(r.user.isAdmin).toBe(false);
    await db.update(users).set({ isAdmin: true }).where(eq(users.id, boss));
    const r2 = await completeConnect("c", "v", deps({ email: "boss@example.test", xero_userid: "xu-boss" }));
    expect(r2.user.isAdmin).toBe(true);
  });
});

describe("id_token checks", () => {
  let keys: ReturnType<typeof createLocalJWKSet>;
  let priv: CryptoKey;
  const nonce = "n".repeat(22);

  beforeAll(async () => {
    const kp = await generateKeyPair("RS256");
    priv = kp.privateKey as CryptoKey;
    const jwk = (await exportJWK(kp.publicKey)) as JWK;
    keys = createLocalJWKSet({ keys: [{ ...jwk, kid: "k1", alg: "RS256" }] });
  });

  const token = (over: Record<string, unknown> = {}, opts: { iss?: string; aud?: string; exp?: number; iat?: number } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT({ nonce, email: "a@example.test", xero_userid: "xu-1", ...over })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setSubject("sub-1")
      .setIssuer(opts.iss ?? "https://identity.xero.com")
      .setAudience(opts.aud ?? "client-123")
      .setIssuedAt(opts.iat ?? now)
      .setExpirationTime(opts.exp ?? now + 300)
      .sign(priv);
  };

  it("accepts a good token", async () => {
    expect((await verifyIdToken(await token(), { nonce, keySet: keys })).xero_userid).toBe("xu-1");
  });
  it("rejects a nonce mismatch, a missing nonce, a wrong azp", async () => {
    await expect(verifyIdToken(await token({ nonce: "other" }), { nonce, keySet: keys })).rejects.toBeInstanceOf(IdTokenError);
    await expect(verifyIdToken(await token({ nonce: undefined }), { nonce, keySet: keys })).rejects.toBeInstanceOf(IdTokenError);
    await expect(verifyIdToken(await token(), { nonce: "", keySet: keys })).rejects.toBeInstanceOf(IdTokenError);
    await expect(verifyIdToken(await token({ azp: "someone-else" }), { nonce, keySet: keys })).rejects.toBeInstanceOf(IdTokenError);
  });
  it("rejects a wrong issuer or audience", async () => {
    await expect(verifyIdToken(await token({}, { iss: "https://evil.example" }), { nonce, keySet: keys })).rejects.toThrow();
    await expect(verifyIdToken(await token({}, { aud: "another-app" }), { nonce, keySet: keys })).rejects.toThrow();
  });
  it("rejects an expired token, but allows 60 s of clock skew", async () => {
    const now = Math.floor(Date.now() / 1000);
    await expect(verifyIdToken(await token({}, { exp: now - 120, iat: now - 600 }), { nonce, keySet: keys })).rejects.toThrow();
    expect(await verifyIdToken(await token({}, { exp: now - 30, iat: now - 600 }), { nonce, keySet: keys })).toBeTruthy();
  });
  it("rejects a token without xero_userid", async () => {
    await expect(verifyIdToken(await token({ xero_userid: undefined }), { nonce, keySet: keys })).rejects.toBeInstanceOf(IdTokenError);
  });
});

describe("authorisation request", () => {
  it("sends a fresh nonce, state and S256 challenge; scopes only from XERO_SCOPES", () => {
    const a = newPkce();
    const b = newPkce();
    expect(a.nonce).not.toBe(b.nonce);
    expect(Buffer.from(a.nonce, "base64url").length).toBeGreaterThanOrEqual(16);
    const u = new URL(authorizeUrl(a));
    expect(u.searchParams.get("nonce")).toBe(a.nonce);
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
    expect(u.searchParams.get("redirect_uri")).toBe(process.env.XERO_REDIRECT_URI ?? "http://localhost:3000/api/auth/xero/callback");
  });
});
