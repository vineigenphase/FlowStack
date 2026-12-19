/**
 * SECURITY-BUILD §1.4: versioned token keys + rotation, invalid_grant handling, the remote-database guard, and no
 * token in responses, logs or UI code.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { Writable } from "node:stream";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { freshDb } from "../helpers/db";
import { adminDb } from "@/lib/db/client";
import { auditLog, orgs, xeroConnections } from "@/db/schema";
import { currentKeyVersion, keyRing, open, seal } from "@/lib/crypto";
import { resetEnv } from "@/lib/env";
import { getAccessToken, resealGrant } from "@/lib/xero/tokens";
import { TokenError } from "@/lib/xero/oauth";
import { handle } from "@/lib/api";
import { REDACT } from "@/lib/log";
import { checkDbGuard, isLocalDbUrl } from "../../scripts/guard-env";

const K1 = Buffer.alloc(32, 1).toString("base64");
const K2 = Buffer.alloc(32, 2).toString("base64");
const ACCESS = "eyJhbGciOiJSUzI1NiJ9.access-token-body.sig";

let close: () => Promise<void>;
let orgId: string;

function useKeys(keys: string, legacy = "") {
  process.env.TOKEN_ENC_KEYS = keys;
  process.env.TOKEN_ENC_KEY = legacy;
  resetEnv();
}

beforeAll(async () => {
  useKeys(`v1:${K1}`);
  close = (await freshDb()).close;
  orgId = (await (await adminDb()).insert(orgs).values({ name: "Keys Ltd" }).returning())[0]!.id;
});
afterAll(() => {
  delete process.env.TOKEN_ENC_KEYS;
  delete process.env.TOKEN_ENC_KEY;
  resetEnv();
  return close();
});

describe("key ring", () => {
  it("newest version seals; every listed version opens; an unknown version fails", async () => {
    useKeys(`v1:${K1}`);
    const old = await seal("tok-a");
    useKeys(`v1:${K1},v2:${K2}`);
    expect(currentKeyVersion()).toBe(2);
    const fresh = await seal("tok-b");
    expect(await open(old, 1)).toBe("tok-a");
    expect(await open(fresh, 2)).toBe("tok-b");
    await expect(open(fresh, 1)).rejects.toThrow();
    await expect(open(fresh, 3)).rejects.toThrow(/v3/);
  });

  it("the old TOKEN_ENC_KEY still opens as v1", async () => {
    useKeys("", K1);
    const s = await seal("legacy");
    useKeys(`v2:${K2}`, K1);
    expect(keyRing().has(1)).toBe(true);
    expect(await open(s, 1)).toBe("legacy");
  });

  it("refuses short keys, duplicates and junk", () => {
    useKeys("v1:abcd");
    expect(() => keyRing()).toThrow(/32 bytes/);
    useKeys(`v1:${K1},v1:${K2}`);
    expect(() => keyRing()).toThrow(/twice/);
    useKeys(`key1=${K1}`);
    expect(() => keyRing()).toThrow(/v1:/);
    useKeys(`v1:${K1}`);
  });
});

describe("rotation", () => {
  it("keys:rotate re-seals a grant with the newest key; tokens still open", async () => {
    useKeys(`v1:${K1}`);
    const db = await adminDb();
    const [c] = await db
      .insert(xeroConnections)
      .values({ orgId, tenantId: "t-rot", grantKey: "g-rot", encAccess: await seal("acc"), encRefresh: await seal("ref"), keyVersion: 1, expiresAt: new Date(Date.now() + 3600_000) })
      .returning();
    useKeys(`v1:${K1},v2:${K2}`);
    expect(await resealGrant("g-rot")).toBe(true);
    const [after] = await db.select().from(xeroConnections).where(eq(xeroConnections.id, c!.id));
    expect(after!.keyVersion).toBe(2);
    expect(await open(after!.encRefresh!, 2)).toBe("ref");
    expect(await getAccessToken(c!.id)).toBe("acc");
    expect(await resealGrant("g-rot")).toBe(false);
  });
});

describe("invalid_grant", () => {
  it("marks every connection on the grant 'error', deletes its tokens, and audits it", async () => {
    useKeys(`v1:${K1}`);
    const db = await adminDb();
    const mk = async (t: string) =>
      (await db.insert(xeroConnections).values({ orgId, tenantId: t, grantKey: "g-dead", encAccess: await seal("a"), encRefresh: await seal("r"), expiresAt: new Date(0) }).returning())[0]!;
    const a = await mk("t-dead-1");
    const b = await mk("t-dead-2");
    const refresh = async () => {
      throw new TokenError(400, "invalid_grant");
    };
    await expect(getAccessToken(a.id, { refresh })).rejects.toBeInstanceOf(TokenError);
    for (const id of [a.id, b.id]) {
      const [r] = await db.select().from(xeroConnections).where(eq(xeroConnections.id, id));
      expect(r).toMatchObject({ status: "error", encAccess: null, encRefresh: null });
    }
    const rows = await db.select().from(auditLog).where(eq(auditLog.action, "xero.token_refresh_failed"));
    expect(rows.length).toBe(2);
    expect(rows[0]!.target).toMatchObject({ outcome: "failure", reason: "invalid_grant" });
    // A connection in error never tries to refresh again.
    await expect(getAccessToken(a.id)).rejects.toThrow(/not active/);
  });

  it("a token error keeps only the OAuth code, never Xero's body", () => {
    const e = new TokenError(400, "invalid_grant");
    expect(e.message).toBe("Xero token endpoint 400: invalid_grant");
  });
});

describe("remote-database guard", () => {
  const prod = "postgresql://u:p@ep-bold-x.eu-west-2.aws.neon.tech/neondb?sslmode=require";
  it("local URLs pass; a remote one is refused without both confirmations", () => {
    for (const u of ["", "pglite:.tmp", "memory://", "postgres://u:p@localhost:5432/db", undefined]) expect(isLocalDbUrl(u)).toBe(true);
    expect(isLocalDbUrl(prod)).toBe(false);
    expect(checkDbGuard([], { DATABASE_URL_UNPOOLED: prod }).ok).toBe(false);
    expect(checkDbGuard(["--remote-confirmed"], { DATABASE_URL: prod }).ok).toBe(false);
    expect(checkDbGuard([], { DATABASE_URL: prod, FLOWSTACK_ALLOW_REMOTE: "1" }).ok).toBe(false);
    expect(checkDbGuard(["--remote-confirmed"], { DATABASE_URL: prod, FLOWSTACK_ALLOW_REMOTE: "1" }).ok).toBe(true);
    expect(checkDbGuard([], { DATABASE_ADMIN_URL: prod, VERCEL: "1" }).ok).toBe(true);
  });
});

describe("tokens never leak", () => {
  it("a route error that carries a token returns no token text", async () => {
    const r = await handle(async () => {
      throw new Error(`boom access_token=${ACCESS} refresh_token=rt-123`);
    })();
    const text = await r.text();
    expect(r.status).toBe(500);
    expect(text).not.toMatch(/eyJ|access_token|refresh_token|rt-123/);
  });

  it("the logger redacts tokens, codes, state, nonce, id_token, client_secret, cookies and authorization", () => {
    const lines: string[] = [];
    const sink = new Writable({ write: (c, _e, cb) => (lines.push(String(c)), cb()) });
    const out = pino({ level: "info", redact: { paths: REDACT, censor: "[redacted]" } }, sink);
    out.info({ access_token: ACCESS, refresh_token: "rt-9", id_token: "eyJid", code: "auth-code", state: "st-9", nonce: "nn-9", client_secret: "cs-9", authorization: "Bearer x", cookie: "fs=1", nested: { access_token: ACCESS, code: "c2-9" } }, "x");
    const all = lines.join("");
    for (const secret of [ACCESS, "rt-9", "eyJid", "auth-code", "st-9", "nn-9", "cs-9", "Bearer x", "fs=1", "c2-9"]) expect(all).not.toContain(secret);
  });

  it("no page, component or client code can read sealed tokens", () => {
    const files = execFileSync("git", ["ls-files", "-z", "app", "components"], { encoding: "utf8" }).split("\0").filter((f) => /\.(ts|tsx)$/.test(f) && fs.existsSync(f));
    const bad = files.filter((f) => /encAccess|encRefresh|enc_access|enc_refresh|from "@\/lib\/crypto"/.test(fs.readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});

