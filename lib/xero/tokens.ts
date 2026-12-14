/**
 * Access tokens per connection. Refresh tokens rotate on every use, so a refresh runs under a
 * Postgres advisory lock per connection: two requests never spend the same refresh token.
 * Tokens are sealed with the newest TOKEN_ENC_KEYS version and opened with the version stored beside them.
 */
import { and, eq, ne, sql } from "drizzle-orm";
import { xeroConnections } from "@/db/schema";
import { adminDb, type Db } from "@/lib/db/client";
import { currentKeyVersion, open, seal } from "@/lib/crypto";
import { audit } from "@/lib/audit";
import { checkInvalidGrantSpike } from "@/lib/security/alerts";
import { refreshTokens, TokenError } from "./oauth";
import type { TokenSet } from "./schemas";

const SKEW_MS = 60_000;

/** Writes a token set to every connection of a grant. */
export async function storeTokens(grantKey: string, t: TokenSet, db?: Db) {
  db ??= await adminDb();
  await db
    .update(xeroConnections)
    .set({
      encAccess: await seal(t.access_token),
      encRefresh: await seal(t.refresh_token),
      keyVersion: currentKeyVersion(),
      expiresAt: new Date(Date.now() + t.expires_in * 1000),
      ...(t.scope ? { scopes: t.scope.split(" ") } : {}),
      lastError: null,
      updatedAt: new Date(),
    })
    .where(and(eq(xeroConnections.grantKey, grantKey), ne(xeroConnections.status, "revoked")));
}

/**
 * Xero refused the refresh token (invalid_grant: revoked in Xero, or unused for 60 days). It can never work again, so
 * every connection on that grant is marked `error`, its tokens are deleted here, and the app shows "Reconnect Xero".
 */
async function deadGrant(connectionId: string) {
  const db = await adminDb();
  const [c] = await db.select({ grantKey: xeroConnections.grantKey, orgId: xeroConnections.orgId }).from(xeroConnections).where(eq(xeroConnections.id, connectionId));
  if (!c) return;
  const rows = await db
    .update(xeroConnections)
    .set({ status: "error", encAccess: null, encRefresh: null, expiresAt: null, lastError: "invalid_grant: reconnect Xero", disconnectedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(xeroConnections.grantKey, c.grantKey), ne(xeroConnections.status, "revoked")))
    .returning({ orgId: xeroConnections.orgId });
  for (const r of rows) {
    await audit({ actor: "system", action: "xero.token_refresh_failed", outcome: "failure", reason: "invalid_grant", orgId: r.orgId, source: "tokens" }, db);
  }
  if (rows.length) await checkInvalidGrantSpike(); // §5.3: 5+ in an hour
}

export async function getAccessToken(
  connectionId: string,
  opts: { force?: boolean; refresh?: typeof refreshTokens } = {},
): Promise<string> {
  const db = await adminDb();
  const doRefresh = opts.refresh ?? refreshTokens;
  try {
    return await refreshUnderLock(connectionId, Boolean(opts.force), doRefresh);
  } catch (e) {
    if (e instanceof TokenError && e.code === "invalid_grant") {
      await deadGrant(connectionId);
      throw e;
    }
    const msg = (e as Error).message.slice(0, 200);
    await db.update(xeroConnections).set({ lastError: msg, updatedAt: new Date() }).where(eq(xeroConnections.id, connectionId));
    throw e;
  }
}

async function refreshUnderLock(connectionId: string, force: boolean, doRefresh: typeof refreshTokens): Promise<string> {
  const db = await adminDb();
  const [row] = await db
    .select({ grantKey: xeroConnections.grantKey })
    .from(xeroConnections)
    .where(eq(xeroConnections.id, connectionId));
  if (!row) throw new Error("Xero connection not found");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${row.grantKey}))`);
    const [c] = await tx.select().from(xeroConnections).where(eq(xeroConnections.id, connectionId));
    if (!c || c.status !== "active" || !c.encRefresh) throw new Error("Xero connection is not active");
    const fresh = c.expiresAt && c.expiresAt.getTime() - Date.now() > SKEW_MS;
    if (fresh && !force && c.encAccess) return open(c.encAccess, c.keyVersion);

    const t = await doRefresh(await open(c.encRefresh, c.keyVersion));
    await storeTokens(c.grantKey, t, tx as unknown as Db);
    return t.access_token;
  });
}

/**
 * Re-seal one grant's tokens with the newest key (pnpm keys:rotate). Runs under the same lock as a refresh, so a
 * rotation and a refresh never race. Returns true when something was re-sealed.
 */
export async function resealGrant(grantKey: string): Promise<boolean> {
  const db = await adminDb();
  const newest = currentKeyVersion();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${grantKey}))`);
    const rows = await tx.select().from(xeroConnections).where(and(eq(xeroConnections.grantKey, grantKey), ne(xeroConnections.keyVersion, newest)));
    let changed = false;
    for (const c of rows) {
      if (!c.encAccess && !c.encRefresh) {
        await tx.update(xeroConnections).set({ keyVersion: newest }).where(eq(xeroConnections.id, c.id));
        continue;
      }
      await tx
        .update(xeroConnections)
        .set({
          encAccess: c.encAccess ? await seal(await open(c.encAccess, c.keyVersion)) : null,
          encRefresh: c.encRefresh ? await seal(await open(c.encRefresh, c.keyVersion)) : null,
          keyVersion: newest,
        })
        .where(eq(xeroConnections.id, c.id));
      changed = true;
    }
    return changed;
  });
}
