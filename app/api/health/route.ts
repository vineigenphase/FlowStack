import { NextResponse } from "next/server";
import { env, isDeployed, missingForDeploy, tokenKeysOk } from "@/lib/env";
import { pingDb } from "@/lib/db/client";
import { dbUrlUsesTls } from "@/lib/db/tls";

export const dynamic = "force-dynamic";

/** DB + config check. Reports which settings are present, never their values. */
export async function GET() {
  const e = env();
  let db: "ok" | "error" = "ok";
  try {
    await pingDb();
  } catch {
    db = "error";
  }
  const config = {
    xero_mode: e.XERO_MODE,
    xero_client: Boolean(e.XERO_CLIENT_ID && e.XERO_CLIENT_SECRET),
    token_key: tokenKeysOk(e),
    session_secret: e.SESSION_SECRET.length >= 32,
    llm: e.LLM_ENABLED,
    database: e.DATABASE_URL ? "postgres" : "pglite",
    db_tls: [e.DATABASE_URL, process.env.DATABASE_URL_UNPOOLED, e.DATABASE_ADMIN_URL].every((u) => dbUrlUsesTls(u)),
  };
  const missing = isDeployed() ? missingForDeploy(e) : [];
  const ok = db === "ok" && missing.length === 0;
  return NextResponse.json({ ok, db, config, missing, env: process.env.VERCEL_ENV ?? "local" }, { status: ok ? 200 : 503 });
}
