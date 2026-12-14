/**
 * pnpm incident:revoke-all (SECURITY-BUILD §5.4). For a suspected breach: revokes every Xero refresh token at Xero,
 * deletes our copies, and ends every session. Businesses must reconnect Xero (within 30 days, or retention deletes
 * their data: see docs/security/incident-response.md). Asks for typed confirmation.
 * Refuses a remote database (production included) unless --remote-confirmed AND FLOWSTACK_ALLOW_REMOTE=1.
 */
import { createInterface } from "node:readline/promises";
import { loadEnvFiles } from "./_env";
import { guardEnv } from "./guard-env";

loadEnvFiles();
guardEnv();

const PHRASE = "REVOKE ALL";
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = await rl.question(
  `This revokes Xero access for EVERY business and signs EVERYONE out.\nType "${PHRASE}" to go on: `,
).catch(() => "");
rl.close();
if (typed.trim() !== PHRASE) {
  console.log("Not confirmed. Nothing changed.");
  process.exit(1);
}

const { revokeAllXero, revokeAllSessions, connectionsWithTokens } = await import("@/lib/security/incident");
const actor = `incident:${process.env.USERNAME ?? process.env.USER ?? "operator"}`;
const x = await revokeAllXero({ actor });
const s = await revokeAllSessions(actor);
const left = await connectionsWithTokens();
console.log(`Xero: ${x.connections} connection(s) on ${x.grants} grant(s); revoked at Xero ${x.revokedAtXero}, failed ${x.xeroFailures}.`);
console.log(`Sessions ended: ${s}. Connections still holding tokens: ${left}.`);
if (x.xeroFailures) console.log("Some Xero revocations failed: our copies are deleted anyway. Ask Xero (api@xero.com) to revoke the app's tokens too.");
process.exit(left ? 1 : 0);
