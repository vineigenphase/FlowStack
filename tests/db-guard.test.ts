/**
 * SECURITY-BUILD §3 (23 Nov incident): no script, tool or test can open a remote database (maybe production) unless
 * --remote-confirmed AND FLOWSTACK_ALLOW_REMOTE=1. Enforced inside openDb(), so every script is covered.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { assertDbAllowed } from "@/lib/db/guard";
import { openDb } from "@/lib/db/client";

const REMOTE = "postgresql://u:p@ep-example.eu-west-2.aws.neon.tech/db?sslmode=require";

describe("remote database guard in openDb", () => {
  it("openDb refuses a remote URL from a script without both confirmations", async () => {
    const saved = { V: process.env.VERCEL, N: process.env.NEXT_RUNTIME };
    delete process.env.VERCEL;
    delete process.env.NEXT_RUNTIME;
    try {
      await expect(openDb(REMOTE)).rejects.toThrow(/Refusing: DATABASE_URL point at a remote database/);
    } finally {
      if (saved.V) process.env.VERCEL = saved.V;
      if (saved.N) process.env.NEXT_RUNTIME = saved.N;
    }
  });

  it("checks the URL opened and every DB variable (the incident: DATABASE_URL_UNPOOLED won)", () => {
    expect(() => assertDbAllowed(REMOTE, [], {})).toThrow(/DATABASE_URL/);
    expect(() => assertDbAllowed("pglite:/tmp/x", [], { DATABASE_URL_UNPOOLED: REMOTE })).toThrow(/DATABASE_URL_UNPOOLED/);
    expect(() => assertDbAllowed("", [], { DATABASE_ADMIN_URL: REMOTE })).toThrow(/DATABASE_ADMIN_URL/);
  });

  it("both confirmations are needed; either alone is refused", () => {
    expect(() => assertDbAllowed(REMOTE, ["--remote-confirmed"], {})).toThrow();
    expect(() => assertDbAllowed(REMOTE, [], { FLOWSTACK_ALLOW_REMOTE: "1" })).toThrow();
    expect(() => assertDbAllowed(REMOTE, ["--remote-confirmed"], { FLOWSTACK_ALLOW_REMOTE: "1" })).not.toThrow();
  });

  it("local databases, the Next server and Vercel are allowed", () => {
    for (const u of ["", "memory://", "pglite:./x", "postgresql://u:p@localhost:5432/db"]) expect(() => assertDbAllowed(u, [], {})).not.toThrow();
    expect(() => assertDbAllowed(REMOTE, [], { NEXT_RUNTIME: "nodejs" })).not.toThrow();
    expect(() => assertDbAllowed(REMOTE, [], { VERCEL: "1" })).not.toThrow();
  });

  it("the guard sits on openDb's only remote path", () => {
    const src = fs.readFileSync("lib/db/client.ts", "utf8");
    const i = src.indexOf("assertDbAllowed(url)");
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(src.indexOf('await import("postgres")'));
  });
});
