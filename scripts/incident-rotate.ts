/**
 * pnpm incident:rotate (SECURITY-BUILD §5.4). For a suspected leak of SESSION_SECRET or a token key:
 *   1. ends every session in the database now (server-side sessions: this alone signs everyone out);
 *   2. prints a new SESSION_SECRET and a new token key, once (never stored), with the steps to put them in Vercel
 *      and re-seal every Xero token (pnpm keys:rotate).
 * Asks for typed confirmation. Refuses a remote database unless --remote-confirmed AND FLOWSTACK_ALLOW_REMOTE=1.
 */
import { createInterface } from "node:readline/promises";
import { loadEnvFiles } from "./_env";
import { guardEnv } from "./guard-env";

loadEnvFiles();
guardEnv();

const PHRASE = "ROTATE";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = await rl.question(`This signs EVERYONE out and prints new secrets.\nType "${PHRASE}" to go on: `).catch(() => "");
rl.close();
if (typed.trim() !== PHRASE) {
  console.log("Not confirmed. Nothing changed.");
  process.exit(1);
}

const { revokeAllSessions, newSecrets } = await import("@/lib/security/incident");
const { currentKeyVersion } = await import("@/lib/crypto");
const actor = `incident:${process.env.USERNAME ?? process.env.USER ?? "operator"}`;
const ended = await revokeAllSessions(actor);
const next = currentKeyVersion() + 1;
const s = newSecrets();

console.log(`Sessions ended: ${ended}.

New values (shown once; copy them straight into Vercel, don't save them anywhere else):
  SESSION_SECRET=${s.sessionSecret}
  new token key: v${next}:${s.tokenKey}

Steps (Production, then Preview with its own values: run this again for Preview):
  1. Vercel → Settings → Environment Variables:
     - SESSION_SECRET = the value above
     - TOKEN_ENC_KEYS = <the current list>,v${next}:${s.tokenKey}   (keep the old keys listed for now)
  2. Redeploy, so the new values are live.
  3. Re-seal every Xero token with the new key, against that environment's database:
       FLOWSTACK_ALLOW_REMOTE=1 pnpm keys:rotate --remote-confirmed
  4. When it reports 0 tokens on older keys, remove the old key(s) from TOKEN_ENC_KEYS and redeploy.
  5. If the old key itself leaked, also run pnpm incident:revoke-all: re-sealing doesn't help if the
     sealed tokens were copied together with the old key.`);
process.exit(0);
