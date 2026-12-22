/**
 * The work behind /api/auth/xero/callback, kept out of the route so it can be tested.
 * code → tokens → verified identity → tenants → user/org/connection rows (tokens encrypted).
 */
import { randomUUID } from "node:crypto";
import { and, count, eq, ne } from "drizzle-orm";
import { orgMembers, orgs, users, xeroConnections } from "@/db/schema";
import { adminDb } from "@/lib/db/client";
import { env } from "@/lib/env";
import { currentKeyVersion, open, seal } from "@/lib/crypto";
import {
  deleteConnection,
  exchangeCode,
  listConnections,
  revokeRefreshToken,
  verifyIdToken,
  type XeroIdentity,
} from "@/lib/xero/oauth";
import { getAccessToken } from "@/lib/xero/tokens";
import { AccessDeniedError, checkAccess, type Access } from "@/lib/access";
import { audit } from "@/lib/audit";
import { trialEnd } from "@/lib/plan";

/** The Xero identity doesn't match the account it claims (owner decision 10 Dec 2026). Refused and audit-logged. */
export class IdentityConflictError extends Error {
  constructor(public reason: "xero_user_id_mismatch") {
    super("This email belongs to a FlowStack account linked to a different Xero login.");
  }
}

type Tx = Parameters<Parameters<Awaited<ReturnType<typeof adminDb>>["transaction"]>[0]>[0];

/**
 * Find the FlowStack user for a verified Xero identity (SECURITY-BUILD §1.2 step 4, owner decision 10 Dec 2026):
 * 1. by xero_user_id;
 * 2. else by email, only when that user's xero_user_id is still empty, which is then filled in;
 * 3. else a new user.
 * A stored xero_user_id is never overwritten with a different one: that sign-in is refused. is_admin is never set here.
 */
export async function findOrCreateUser(tx: Tx, who: XeroIdentity) {
  const email = who.email.toLowerCase();
  const name = [who.given_name, who.family_name].filter(Boolean).join(" ") || null;
  const xeroUserId = who.xero_userid;
  const [byId] = await tx.select().from(users).where(eq(users.xeroUserId, xeroUserId));
  if (byId) {
    // Email is an attribute: follow Xero's change unless another account already holds that address.
    const [clash] = byId.email === email ? [] : await tx.select({ id: users.id }).from(users).where(eq(users.email, email));
    const [u] = await tx
      .update(users)
      .set({ name, ...(byId.email !== email && !clash ? { email } : {}) })
      .where(eq(users.id, byId.id))
      .returning();
    return { user: u!, matched: "xero_user_id" as const };
  }
  const [byEmail] = await tx.select().from(users).where(eq(users.email, email));
  if (byEmail) {
    if (byEmail.xeroUserId && byEmail.xeroUserId !== xeroUserId) throw new IdentityConflictError("xero_user_id_mismatch");
    const [u] = await tx.update(users).set({ name, xeroUserId }).where(eq(users.id, byEmail.id)).returning();
    return { user: u!, matched: "email_first_link" as const };
  }
  const [u] = await tx.insert(users).values({ email, name, xeroUserId }).returning();
  return { user: u!, matched: "new" as const };
}

export type ConnectDeps = {
  exchange?: typeof exchangeCode;
  verify?: (idToken: string, nonce: string) => Promise<XeroIdentity>;
  connections?: typeof listConnections;
  /** NEXT-STEPS P0.5: the invite code typed on /connect (ACCESS_MODE=invite). */
  invite?: string | null;
  /** Undo a refused connect at Xero (tests pass a stub). */
  undo?: (accessToken: string, refreshToken: string, connectionIds: string[]) => Promise<void>;
};

/** A refused person authorised our app at Xero: remove those connections so they don't count against the plan cap. */
async function undoAtXero(accessToken: string, refreshToken: string, connectionIds: string[]) {
  for (const id of connectionIds) await deleteConnection(accessToken, id).catch(() => {});
  await revokeRefreshToken(refreshToken).catch(() => {});
}

export async function completeConnect(code: string, verifier: string, deps: ConnectDeps = {}, nonce = "") {
  const tokens = await (deps.exchange ?? exchangeCode)(code, verifier);
  if (!tokens.id_token) throw new Error("Xero did not return an id_token (is the openid scope requested?)");
  const who = await (deps.verify ?? ((t: string, n: string) => verifyIdToken(t, { nonce: n })))(tokens.id_token, nonce);
  const tenants = await (deps.connections ?? listConnections)(tokens.access_token);
  if (!tenants.length) throw new Error("No Xero organisation was authorised");

  const db = await adminDb();
  const email = who.email.toLowerCase();
  const grantKey = randomUUID();
  const encAccess = await seal(tokens.access_token);
  const encRefresh = await seal(tokens.refresh_token);
  const keyVersion = currentKeyVersion();
  const expiresAt = new Date(Date.now() + tokens.expires_in * 1000);
  const scopes = tokens.scope?.split(" ") ?? [];

  const cap = env().XERO_CONNECTION_CAP;
  try {
    return await connectRows();
  } catch (e) {
    // Refused people authorised our app at Xero: give that access back (nothing was stored; the transaction rolled back).
    if (e instanceof AccessDeniedError || e instanceof IdentityConflictError) {
      await (deps.undo ?? undoAtXero)(tokens.access_token, tokens.refresh_token, tenants.map((t) => t.id));
    }
    throw e;
  }

  function connectRows() {
  return db.transaction(async (tx) => {
    // v1.1 I: the plan cap (Starter 5) counts every business on our app, not per user.
    // NEXT-STEPS P0.5: invite-only gate, decided before any row is written (a refusal rolls everything back).
    const access: Access = await checkAccess(tx as unknown as Parameters<typeof checkAccess>[0], email, deps.invite);
    const [c0] = await tx.select({ n: count() }).from(xeroConnections).where(ne(xeroConnections.status, "revoked"));
    let used = Number(c0?.n ?? 0);
    const capped: string[] = [];
    const { user, matched } = await findOrCreateUser(tx as unknown as Tx, who);

    const orgIds: string[] = [];
    const created: string[] = [];
    for (const t of tenants) {
      const [existing] = await tx.select().from(xeroConnections).where(eq(xeroConnections.tenantId, t.tenantId));
      let orgId: string;
      if (existing) {
        orgId = existing.orgId;
        await tx
          .update(xeroConnections)
          .set({ connectionId: t.id, grantKey, encAccess, encRefresh, keyVersion, expiresAt, scopes, status: "active", lastError: null, disconnectedAt: null, updatedAt: new Date() })
          .where(eq(xeroConnections.id, existing.id));
      } else if (used >= cap) {
        // Over the cap: don't take on a new business. Reconnecting one we already have always works.
        capped.push(t.tenantName ?? "Xero organisation");
        continue;
      } else {
        used++;
        const [o] = await tx.insert(orgs).values({ name: t.tenantName ?? "Xero organisation", designPartner: access.tester, plan: "trial", trialEndsAt: trialEnd(new Date()) }).returning();
        orgId = o!.id;
        created.push(orgId);
        await tx.insert(xeroConnections).values({ orgId, tenantId: t.tenantId, connectionId: t.id, grantKey, encAccess, encRefresh, keyVersion, expiresAt, scopes });
      }
      await tx.insert(orgMembers).values({ orgId, userId: user!.id, role: existing ? "member" : "owner" }).onConflictDoNothing();
      await audit({ actor: user!.id, action: existing ? "xero.reconnected" : "xero.connected", outcome: "success", orgId, source: "connect" }, tx as never);
      orgIds.push(orgId);
    }
    return { user, orgIds, created, capped, access, matched, authEventId: who.authentication_event_id ?? null };
  });
  }
}

/**
 * Disconnect one org: remove our access to that tenant at Xero, delete its tokens immediately.
 * The refresh token is revoked only when no other active connection shares the grant.
 */
export async function disconnectOrg(orgId: string, deps: { fetchImpl?: typeof fetch; actor?: string; req?: Request } = {}) {
  const db = await adminDb();
  const [c] = await db
    .select()
    .from(xeroConnections)
    .where(and(eq(xeroConnections.orgId, orgId), ne(xeroConnections.status, "revoked")));
  if (!c) return { disconnected: false };

  let xeroCleanup = true;
  try {
    const access = await getAccessToken(c.id);
    if (c.connectionId) await deleteConnection(access, c.connectionId, deps.fetchImpl);
    const siblings = await db
      .select({ id: xeroConnections.id })
      .from(xeroConnections)
      .where(and(eq(xeroConnections.grantKey, c.grantKey), ne(xeroConnections.id, c.id), eq(xeroConnections.status, "active")));
    if (!siblings.length && c.encRefresh) await revokeRefreshToken(await open(c.encRefresh, c.keyVersion), deps.fetchImpl);
  } catch {
    // Xero-side cleanup is best effort; our copy of the tokens is deleted regardless.
    xeroCleanup = false;
  }
  await db
    .update(xeroConnections)
    .set({ encAccess: null, encRefresh: null, expiresAt: null, status: "revoked", disconnectedAt: new Date(), updatedAt: new Date() })
    .where(eq(xeroConnections.id, c.id));
  await audit({
    actor: deps.actor ?? "system",
    action: "xero.disconnected",
    outcome: "success",
    orgId,
    source: "disconnect",
    req: deps.req,
    detail: { xero_cleanup: xeroCleanup },
  });
  return { disconnected: true };
}
