/**
 * SECURITY-BUILD §3 (the 23 Nov 2026 incident): a script that touches a database refuses any non-local
 * DATABASE_URL / DATABASE_URL_UNPOOLED / DATABASE_ADMIN_URL unless BOTH `--remote-confirmed` is passed AND
 * FLOWSTACK_ALLOW_REMOTE=1 is set. Local = empty (PGlite default), pglite:, memory://, or localhost/127.0.0.1.
 * Vercel's own build (db:migrate) is exempt: it runs with VERCEL set, against that environment's database.
 */
const DB_VARS = ["DATABASE_URL", "DATABASE_URL_UNPOOLED", "DATABASE_ADMIN_URL"] as const;

export function isLocalDbUrl(url: string | undefined): boolean {
  if (!url) return true;
  if (/^(pglite:|memory:\/\/)/.test(url)) return true;
  try {
    return ["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Names of the database settings that point somewhere other than this machine. */
export function remoteDbVars(env: Record<string, string | undefined> = process.env): string[] {
  return DB_VARS.filter((k) => !isLocalDbUrl(env[k]));
}

export type GuardResult = { ok: true; remote: string[] } | { ok: false; remote: string[]; message: string };

export function checkDbGuard(argv: string[] = process.argv, env: Record<string, string | undefined> = process.env): GuardResult {
  const remote = remoteDbVars(env);
  if (!remote.length || env.VERCEL) return { ok: true, remote };
  if (argv.includes("--remote-confirmed") && env.FLOWSTACK_ALLOW_REMOTE === "1") return { ok: true, remote };
  return {
    ok: false,
    remote,
    message:
      `Refusing: ${remote.join(", ")} point at a remote database (maybe production). ` +
      "Blank them for local work, or pass --remote-confirmed AND set FLOWSTACK_ALLOW_REMOTE=1 if the owner approved this run.",
  };
}

/** Call first thing in a script that opens a database. Exits the process when refused. */
export function guardEnv(argv: string[] = process.argv, env: Record<string, string | undefined> = process.env): void {
  const r = checkDbGuard(argv, env);
  if (!r.ok) {
    console.error(r.message);
    process.exit(2);
  }
  if (r.remote.length && !env.VERCEL) console.warn(`Remote database confirmed: ${r.remote.join(", ")}`);
}
