/** SECURITY-BUILD §2.6: pnpm security:check rules and the database TLS rule. */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { checkEnv, scanBundle } from "../scripts/security-check";
import { dbUrlUsesTls } from "@/lib/db/tls";

describe("database TLS (sslmode)", () => {
  it("remote URLs need sslmode=require (or verify-*); local and PGlite don't", () => {
    expect(dbUrlUsesTls("postgresql://u:p@ep-x.eu-west-2.aws.neon.tech/db?sslmode=require")).toBe(true);
    expect(dbUrlUsesTls("postgresql://u:p@ep-x.eu-west-2.aws.neon.tech/db?sslmode=verify-full")).toBe(true);
    expect(dbUrlUsesTls("postgresql://u:p@ep-x.eu-west-2.aws.neon.tech/db")).toBe(false);
    expect(dbUrlUsesTls("postgresql://u:p@ep-x.eu-west-2.aws.neon.tech/db?sslmode=prefer")).toBe(false);
    expect(dbUrlUsesTls("postgresql://u:p@ep-x.eu-west-2.aws.neon.tech/db?sslmode=disable")).toBe(false);
    expect(dbUrlUsesTls("postgresql://u:p@localhost:5432/db")).toBe(true);
    expect(dbUrlUsesTls("")).toBe(true);
    expect(dbUrlUsesTls(undefined)).toBe(true);
    expect(dbUrlUsesTls("memory://")).toBe(true);
    expect(dbUrlUsesTls("./.pglite")).toBe(true);
  });

  it("the deployed environment's URLs (if any are set here) use TLS", () => {
    for (const k of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "DATABASE_ADMIN_URL"]) expect({ k, ok: dbUrlUsesTls(process.env[k]) }).toEqual({ k, ok: true });
  });
});

describe("security:check env rules", () => {
  it("passes a correct production deploy", () => {
    expect(checkEnv({ VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "production", XERO_MODE: "live", DATABASE_URL: "postgresql://u:p@h.neon.tech/d?sslmode=require" })).toEqual([]);
  });
  it("flags NODE_ENV, DEV_TOOLS, fixtures mode and a non-TLS database", () => {
    const rules = checkEnv({ VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "development", DEV_TOOLS: "true", XERO_MODE: "fixtures", DATABASE_URL: "postgresql://u:p@h.neon.tech/d" }).map((f) => f.rule);
    expect(rules.sort()).toEqual(["db_tls", "dev_login", "dev_tools", "node_env"]);
  });
  it("DEV_TOOLS in production only with DEV_TOOLS_DELIBERATE=1; fine on previews", () => {
    expect(checkEnv({ VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "production", DEV_TOOLS: "true", DEV_TOOLS_DELIBERATE: "1" })).toEqual([]);
    expect(checkEnv({ VERCEL: "1", VERCEL_ENV: "preview", NODE_ENV: "production", DEV_TOOLS: "true" })).toEqual([]);
  });
  it("findings never contain the values", () => {
    const f = checkEnv({ DATABASE_URL: "postgresql://user:hunter2@h.neon.tech/d" });
    expect(JSON.stringify(f)).not.toMatch(/hunter2|neon\.tech/);
  });
});

describe("security:check bundle scan", () => {
  it("finds secrets in static files and passes clean ones", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fs-bundle-"));
    fs.mkdirSync(path.join(dir, "chunks"));
    fs.writeFileSync(path.join(dir, "chunks", "ok.js"), "console.log('hello')");
    expect(scanBundle(dir)).toEqual([]);
    fs.writeFileSync(path.join(dir, "chunks", "bad.js"), "const k='sk_live_" + "abcdefghijkl'; const s=process.env.SESSION_" + "SECRET;");
    const f = scanBundle(dir);
    expect(f.map((x) => x.detail).join()).toMatch(/stripe secret key.*bad\.js/);
    expect(f.map((x) => x.detail).join()).toMatch(/session secret env/);
    expect(JSON.stringify(f)).not.toMatch(/abcdefghijkl/);
    fs.rmSync(dir, { recursive: true });
  });
  it("a missing build is a failure, not a pass", () => {
    expect(scanBundle("does-not-exist")).toHaveLength(1);
  });
});
