/**
 * Xero OAuth 2.0 (authorisation code + PKCE) and OIDC id_token checks — BACKEND.md §3.5.
 * These calls go to identity.xero.com and the /connections endpoint, never to the Accounting API.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { z } from "zod";
import { env, xeroScopes } from "@/lib/env";
import { ConnectionsResponse, TokenResponse, type TokenSet } from "./schemas";

export const AUTHORIZE_URL = "https://login.xero.com/identity/connect/authorize";
export const TOKEN_URL = "https://identity.xero.com/connect/token";
export const REVOKE_URL = "https://identity.xero.com/connect/revocation";
export const CONNECTIONS_URL = "https://api.xero.com/connections";
export const ISSUER = "https://identity.xero.com";
export const JWKS_URL = "https://identity.xero.com/.well-known/openid-configuration/jwks";

const b64url = (b: Buffer) => b.toString("base64url");

/** PKCE verifier (32 bytes), state and OIDC nonce (16 bytes each), all single-use (SECURITY-BUILD §1.1). */
export function newPkce() {
  const verifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(verifier).digest());
  const state = b64url(randomBytes(16));
  const nonce = b64url(randomBytes(16));
  return { verifier, challenge, state, nonce };
}

export function authorizeUrl(p: { state: string; challenge: string; nonce: string; promptLogin?: boolean }) {
  const e = env();
  const u = new URL(AUTHORIZE_URL);
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", e.XERO_CLIENT_ID);
  u.searchParams.set("redirect_uri", e.XERO_REDIRECT_URI);
  u.searchParams.set("scope", xeroScopes().join(" "));
  u.searchParams.set("state", p.state);
  u.searchParams.set("nonce", p.nonce);
  u.searchParams.set("code_challenge", p.challenge);
  u.searchParams.set("code_challenge_method", "S256");
  // Admin re-auth asks Xero to show its login again. Xero's discovery document doesn't list prompt values, so this is
  // only sent when XERO_PROMPT_LOGIN is on (NOTES: security build log).
  if (p.promptLogin && e.XERO_PROMPT_LOGIN) u.searchParams.set("prompt", "login");
  return u.toString();
}

function basic() {
  const e = env();
  return "Basic " + Buffer.from(`${e.XERO_CLIENT_ID}:${e.XERO_CLIENT_SECRET}`).toString("base64");
}

/** Every call to Xero's identity server gives up after 10 s (SECURITY-BUILD §1.2 step 3). */
export const IDENTITY_TIMEOUT_MS = 10_000;

/** A refused token call. `code` is the OAuth error code only (e.g. invalid_grant); the body is never kept or logged. */
export class TokenError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(`Xero token endpoint ${status}: ${code}`);
  }
}

async function tokenCall(body: Record<string, string>, fetchImpl: typeof fetch = fetch): Promise<TokenSet> {
  const r = await fetchImpl(TOKEN_URL, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
  });
  const text = await r.text();
  if (!r.ok) {
    let code = "unknown_error";
    try {
      const e = (JSON.parse(text) as { error?: unknown }).error;
      if (typeof e === "string" && /^[a-z_]{1,40}$/.test(e)) code = e;
    } catch {
      // not JSON: keep "unknown_error"
    }
    throw new TokenError(r.status, code);
  }
  return TokenResponse.parse(JSON.parse(text));
}

export function exchangeCode(code: string, verifier: string, fetchImpl?: typeof fetch) {
  return tokenCall(
    { grant_type: "authorization_code", code, redirect_uri: env().XERO_REDIRECT_URI, code_verifier: verifier },
    fetchImpl,
  );
}

export function refreshTokens(refreshToken: string, fetchImpl?: typeof fetch) {
  return tokenCall({ grant_type: "refresh_token", refresh_token: refreshToken }, fetchImpl);
}

export async function revokeRefreshToken(refreshToken: string, fetchImpl: typeof fetch = fetch) {
  await fetchImpl(REVOKE_URL, {
    method: "POST",
    headers: { authorization: basic(), "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: refreshToken, token_type_hint: "refresh_token" }),
    signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
  });
}

export async function listConnections(accessToken: string, fetchImpl: typeof fetch = fetch) {
  const r = await fetchImpl(CONNECTIONS_URL, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
  });
  if (!r.ok) throw new Error(`Xero connections ${r.status}`);
  return ConnectionsResponse.parse(await r.json()).filter((c) => c.tenantType === "ORGANISATION");
}

/** Removes our app's access to one tenant. This touches the connection, not the ledger. */
export async function deleteConnection(accessToken: string, connectionId: string, fetchImpl: typeof fetch = fetch) {
  await fetchImpl(`${CONNECTIONS_URL}/${encodeURIComponent(connectionId)}`, {
    method: "DELETE",
    headers: { authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(IDENTITY_TIMEOUT_MS),
  });
}

/** The identity key is xero_userid (falling back to nothing): email can change at Xero and is only an attribute. */
const IdClaims = z.object({
  sub: z.string().min(1),
  xero_userid: z.string().min(1),
  email: z.string().email(),
  given_name: z.string().optional(),
  family_name: z.string().optional(),
  /** Xero's id for this sign-in, kept in the audit log. */
  authentication_event_id: z.string().optional(),
});
export type XeroIdentity = z.infer<typeof IdClaims>;

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

export class IdTokenError extends Error {
  constructor(public reason: "nonce_mismatch" | "azp_mismatch" | "claims_invalid") {
    super(`id_token rejected: ${reason}`);
  }
}

const sameText = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/**
 * Verifies Xero's id_token (SECURITY-BUILD §1.2 step 4): signature against Xero's JWKS (cached; jose refetches on an
 * unknown kid), iss, aud, exp/iat/nbf with 60 s clock tolerance, the nonce we sent, and azp when present.
 */
export async function verifyIdToken(
  idToken: string,
  opts: { nonce: string; keySet?: Parameters<typeof jwtVerify>[1] },
): Promise<XeroIdentity> {
  if (!opts.keySet) jwks ??= createRemoteJWKSet(new URL(JWKS_URL));
  const clientId = env().XERO_CLIENT_ID;
  const { payload } = await jwtVerify(idToken, (opts.keySet ?? jwks)!, {
    issuer: ISSUER,
    audience: clientId,
    clockTolerance: 60,
    requiredClaims: ["exp", "iat", "sub"],
  });
  if (typeof payload.nonce !== "string" || !opts.nonce || !sameText(payload.nonce, opts.nonce)) throw new IdTokenError("nonce_mismatch");
  if (payload.azp !== undefined && payload.azp !== clientId) throw new IdTokenError("azp_mismatch");
  const claims = IdClaims.safeParse(payload as JWTPayload);
  if (!claims.success) throw new IdTokenError("claims_invalid");
  return claims.data;
}
