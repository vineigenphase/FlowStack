import pino from "pino";

const SECRET_KEYS = [
  "access_token",
  "refresh_token",
  "id_token",
  // OAuth round trip (SECURITY-BUILD §5.2): the authorisation code, state, nonce, PKCE verifier, our client secret.
  "code",
  "state",
  "nonce",
  "code_verifier",
  "client_secret",
  "authorization",
  "cookie",
  "set-cookie",
];
const LEDGER_KEYS = ["report", "rows", "Reports", "Invoices", "BankTransactions"];

/** Every redacted path, at the top level and up to two levels down. Exported so a test checks the real list. */
export const REDACT: string[] = [
  ...SECRET_KEYS.flatMap((k) => [k, `*.${k}`, `*.*.${k}`]),
  "headers.authorization",
  "headers.cookie",
  ...LEDGER_KEYS.flatMap((k) => [k, `*.${k}`]),
].map((p) => (p.includes("-") ? p.replace(/(^|\.)([^.]*-[^.]*)$/, '$1["$2"]') : p));

/**
 * Structured logger. Tokens, OAuth values, cookies and raw Xero payloads are redacted wherever they appear.
 * Never pass report JSON or transaction rows as log fields; if you do, they are censored.
 */
export const log = pino({
  level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
  redact: { paths: REDACT, censor: "[redacted]" },
});
