/** SECURITY-BUILD §1.1: read-only Xero scopes, only from XERO_SCOPES, and no write scope anywhere in the repo. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { resetEnv, xeroScopes } from "@/lib/env";

const OIDC = new Set(["openid", "profile", "email", "offline_access"]);
// Xero API scope families ("files", "assets", "projects" alone are write scopes too).
const SCOPE_TOKEN = /^(?:accounting|payroll|files|assets|projects|bankfeeds|paymentservices|einvoicing)(?:\.[a-z_]+)*$|^finance(?:\.[a-z_]+)+$/;
const STRING_LITERAL = /"([^"\n]*)"|'([^'\n]*)'|`([^`\n]*)`/g;

afterEach(() => {
  delete process.env.XERO_SCOPES;
  resetEnv();
});

describe("Xero scopes", () => {
  it("the default set is OIDC + read-only scopes", () => {
    resetEnv();
    for (const s of xeroScopes()) expect(OIDC.has(s) || s.endsWith(".read"), s).toBe(true);
    expect(xeroScopes()).toEqual(expect.arrayContaining([...OIDC]));
  });

  it("a write scope in XERO_SCOPES is refused", () => {
    process.env.XERO_SCOPES = "openid accounting.transactions";
    resetEnv();
    expect(() => xeroScopes()).toThrow(/non-read/);
  });

  it("no tracked source or config file names a Xero scope without .read", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
      .split("\0")
      .filter((f) => /\.(ts|tsx|js|mjs|json|ya?ml|sh)$|^\.env\.example$/.test(f) && !f.startsWith("data/") && !f.startsWith("tests/") && fs.existsSync(f));
    const bad: string[] = [];
    for (const f of files) {
      const text = fs.readFileSync(f, "utf8");
      // Scopes live in strings (env defaults, scope lists); .env files are KEY=value lines.
      const strings = f.endsWith(".env.example") ? text.split("\n").map((l) => l.split("=").slice(1).join("=")) : [...text.matchAll(STRING_LITERAL)].map((m) => m[1] ?? m[2] ?? m[3] ?? "");
      for (const str of strings) {
        const scopeList = /\b(openid|offline_access)\b/.test(str);
        for (const tok of str.split(/[\s,"]+/)) {
          if (!SCOPE_TOKEN.test(tok) || tok.endsWith(".read")) continue;
          // A bare word ("payroll", "assets") is a category name unless it sits in a scope list.
          if (tok.includes(".") || scopeList) bad.push(`${f}: ${tok}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("the authorisation URL takes nothing from the request", () => {
    const src = fs.readFileSync("app/api/auth/xero/start/route.ts", "utf8");
    expect(src).not.toMatch(/searchParams\.get\(["'](scope|redirect_uri)["']\)/);
  });
});
