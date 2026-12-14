/** Kept for scripts that call the guard explicitly; the logic lives in lib/db/guard.ts (also enforced by openDb). */
export { checkDbGuard, guardEnv, isLocalDbUrl, remoteDbVars, type GuardResult } from "@/lib/db/guard";
