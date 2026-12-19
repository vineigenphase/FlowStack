/**
 * pnpm keys:rotate — re-seal every Xero token with the newest TOKEN_ENC_KEYS version (SECURITY-BUILD §1.4).
 *   1. Add the new key: TOKEN_ENC_KEYS="v1:<old>,v2:<new>" (keep the old one listed).
 *   2. Run this script against that environment's database.
 *   3. When it reports 0 left on old keys, remove the old key from TOKEN_ENC_KEYS.
 * Refuses a remote database (production included) unless --remote-confirmed AND FLOWSTACK_ALLOW_REMOTE=1.
 * Never prints a token.
 */
import { loadEnvFiles } from "./_env";
import { guardEnv } from "./guard-env";

loadEnvFiles();
guardEnv();

const { and, ne, sql } = await import("drizzle-orm");
const { xeroConnections } = await import("@/db/schema");
const { adminDb } = await import("@/lib/db/client");
const { currentKeyVersion } = await import("@/lib/crypto");
const { resealGrant } = await import("@/lib/xero/tokens");

const newest = currentKeyVersion();
const db = await adminDb();
const grants = await db
  .selectDistinct({ grantKey: xeroConnections.grantKey })
  .from(xeroConnections)
  .where(and(ne(xeroConnections.keyVersion, newest), ne(xeroConnections.status, "revoked")));
let resealed = 0;
for (const g of grants) if (await resealGrant(g.grantKey)) resealed++;
const [left] = await db
  .select({ n: sql<number>`count(*)::int` })
  .from(xeroConnections)
  .where(and(ne(xeroConnections.keyVersion, newest), sql`(${xeroConnections.encAccess} is not null or ${xeroConnections.encRefresh} is not null)`));
console.log(`Re-sealed ${resealed} grant(s) with key v${newest}. Tokens still on an older key: ${left?.n ?? 0}.`);
process.exit(0);
