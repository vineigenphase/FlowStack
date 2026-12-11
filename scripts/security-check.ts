/**
 * pnpm security:check (SECURITY-BUILD §2.6). Run in CI after `next build`, and on a deploy's environment.
 * - no secrets in the client bundle (.next/static)
 * - NODE_ENV=production on a Vercel deploy
 * - DEV_TOOLS off in production unless DEV_TOOLS_DELIBERATE=1 (an owner's explicit choice)
 * - dev login unreachable in production
 * - a non-local database URL uses TLS (sslmode=require or verify-full)
 * Reads env presence and file contents only; prints rule names, never values. Exit 1 on any failure.
 */
import fs from "node:fs";
import path from "node:path";
import { dbUrlUsesTls } from "@/lib/db/tls";

export { dbUrlUsesTls };

type Env = Record<string, string | undefined>;
export type Finding = { rule: string; detail: string };

/** Strings that must never reach the browser. Matched literally (prefixes of real secret formats). */
export const BUNDLE_PATTERNS: [string, RegExp][] = [
  ["stripe secret key", /\b(sk|rk)_(live|test)_[A-Za-z0-9]{8,}/],
  ["token key env", /TOKEN_ENC_KEY/],
  ["session secret env", /SESSION_SECRET/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["xero client secret env", /XERO_CLIENT_SECRET/],
  ["database url", /postgres(ql)?:\/\/[^\s"'`]+@/],
  ["anthropic key", /sk-ant-[A-Za-z0-9_-]{10,}/],
];

export function scanBundle(dir: string): Finding[] {
  if (!fs.existsSync(dir)) return [{ rule: "bundle", detail: `${dir} not found: run next build first` }];
  const out: Finding[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|css|json|html|txt|map)$/.test(e.name)) {
        const s = fs.readFileSync(p, "utf8");
        for (const [name, re] of BUNDLE_PATTERNS) if (re.test(s)) out.push({ rule: "bundle", detail: `${name} in ${path.relative(process.cwd(), p)}` });
      }
    }
  };
  walk(dir);
  return out;
}

export function checkEnv(e: Env): Finding[] {
  const out: Finding[] = [];
  const deployed = !!e.VERCEL || e.NODE_ENV === "production";
  const prod = e.VERCEL_ENV === "production" || (!e.VERCEL && e.NODE_ENV === "production");
  if (e.VERCEL && e.NODE_ENV !== "production") out.push({ rule: "node_env", detail: "NODE_ENV is not production on a Vercel deploy" });
  const devTools = /^(1|true|yes)$/i.test(e.DEV_TOOLS ?? "");
  if (prod && devTools && e.DEV_TOOLS_DELIBERATE !== "1") out.push({ rule: "dev_tools", detail: "DEV_TOOLS is on in production without DEV_TOOLS_DELIBERATE=1" });
  if (deployed && e.XERO_MODE === "fixtures") out.push({ rule: "dev_login", detail: "XERO_MODE=fixtures on a deploy (dev login and sample data)" });
  for (const k of ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "DATABASE_ADMIN_URL"]) {
    if (!dbUrlUsesTls(e[k])) out.push({ rule: "db_tls", detail: `${k} is remote without sslmode=require` });
  }
  return out;
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const findings = [...checkEnv(process.env), ...(args.has("--no-bundle") ? [] : scanBundle(".next/static"))];
  // Dev login must be unreachable whenever NODE_ENV=production, whatever XERO_MODE says.
  const { devLoginAllowed } = await import("@/lib/env");
  if (process.env.NODE_ENV === "production" && devLoginAllowed({ NODE_ENV: "production", XERO_MODE: process.env.XERO_MODE } as never)) {
    findings.push({ rule: "dev_login", detail: "devLoginAllowed() is true in production" });
  }
  for (const f of findings) console.error(`FAIL ${f.rule}: ${f.detail}`);
  console.log(findings.length ? `security:check: ${findings.length} problem(s)` : "security:check: ok");
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1] && /security-check\.ts$/.test(process.argv[1])) void main();
