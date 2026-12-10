/**
 * Token encryption (Xero S1/S7): libsodium secretbox = XSalsa20-Poly1305, authenticated, 256-bit key.
 * Output = nonce || ciphertext. Keys are versioned (SECURITY-BUILD §1.4): TOKEN_ENC_KEYS="v1:<base64>,v2:<base64>";
 * the highest version seals, any listed version opens. TOKEN_ENC_KEY (the old single key) still counts as v1.
 * Each sealed token's version is stored next to it (xero_connections.key_version); `pnpm keys:rotate` re-seals.
 */
import sodium from "libsodium-wrappers";
import { env } from "@/lib/env";

export type KeyRing = Map<number, Uint8Array>;

/** Parses TOKEN_ENC_KEYS (+ TOKEN_ENC_KEY as v1). Throws on a malformed entry or a key that isn't 32 bytes. */
export function keyRing(e = env()): KeyRing {
  const ring: KeyRing = new Map();
  const add = (v: number, b64: string) => {
    const k = Buffer.from(b64.trim(), "base64");
    if (k.length !== 32) throw new Error(`Token key v${v} must be 32 bytes, base64 (openssl rand -base64 32)`);
    if (ring.has(v)) throw new Error(`Token key v${v} is listed twice`);
    ring.set(v, new Uint8Array(k));
  };
  for (const part of e.TOKEN_ENC_KEYS.split(",").map((s) => s.trim()).filter(Boolean)) {
    const m = /^v(\d{1,4}):(.+)$/.exec(part);
    if (!m) throw new Error("TOKEN_ENC_KEYS entries look like v1:<base64>");
    add(Number(m[1]), m[2]!);
  }
  if (e.TOKEN_ENC_KEY && !ring.has(1)) add(1, e.TOKEN_ENC_KEY);
  if (!ring.size) throw new Error("Set TOKEN_ENC_KEYS (v1:<base64 32 bytes>) or TOKEN_ENC_KEY");
  return ring;
}

/** The version new tokens are sealed with. */
export function currentKeyVersion(ring: KeyRing = keyRing()): number {
  return Math.max(...ring.keys());
}

export async function seal(plain: string, ring: KeyRing = keyRing()): Promise<Uint8Array> {
  await sodium.ready;
  const k = ring.get(currentKeyVersion(ring))!;
  const nonce = sodium.randombytes_buf(sodium.crypto_secretbox_NONCEBYTES);
  const box = sodium.crypto_secretbox_easy(sodium.from_string(plain), nonce, k);
  const out = new Uint8Array(nonce.length + box.length);
  out.set(nonce, 0);
  out.set(box, nonce.length);
  return out;
}

/** Opens a token sealed with key `version` (default 1, for rows written before versioning). */
export async function open(sealed: Uint8Array, version = 1, ring: KeyRing = keyRing()): Promise<string> {
  await sodium.ready;
  const k = ring.get(version);
  if (!k) throw new Error(`Token key v${version} isn't in TOKEN_ENC_KEYS`);
  const n = sodium.crypto_secretbox_NONCEBYTES;
  const plain = sodium.crypto_secretbox_open_easy(sealed.slice(n), sealed.slice(0, n), k);
  return sodium.to_string(plain);
}
