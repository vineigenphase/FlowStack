import { env } from "@/lib/env";

/**
 * Where "Sign in / Connect Xero" points. On a local copy with sample data and no Xero app keys,
 * the Xero route can only fail, so use the dev sign-in (which is itself refused in production).
 */
// Control characters and whitespace (browsers and the URL parser strip tab/CR/LF, so "/\t/evil.com" becomes
// "//evil.com"), Unicode spaces and separators, and backslashes, which browsers treat as "/".
const UNSAFE_CODES = new Set([0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]);
const isUnsafeCode = (c: number) => c <= 0x20 || (c >= 0x7f && c <= 0xa0) || (c >= 0x2000 && c <= 0x200b) || UNSAFE_CODES.has(c) || c === 0x5c;
const hasUnsafeChar = (s: string) => [...s].some((ch) => isUnsafeCode(ch.codePointAt(0)!));
// The same characters, or a slash, still percent-encoded after one decode (double-encoded input).
const UNSAFE_ENCODED = /%(?:[01][0-9a-f]|20|7f|2f|5c)/i;

/**
 * A return address after sign-in. Only same-site paths survive (SECURITY-BUILD §1.2 step 7, hotfix 10 Dec 2026).
 * `next` normally arrives already decoded once by URLSearchParams; it is decoded once more here only to inspect it,
 * and both forms must be clean. Anything doubtful is dropped (the caller falls back to its default page).
 */
export function safeNext(next: string | null | undefined, appUrl: string = env().APP_URL): string | undefined {
  if (!next || next.length > 200) return undefined;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return undefined;
  }
  for (const s of [next, decoded]) {
    if (hasUnsafeChar(s)) return undefined;
    if (!s.startsWith("/") || s.startsWith("//")) return undefined;
  }
  if (UNSAFE_ENCODED.test(decoded)) return undefined;
  return sameOrigin(next, appUrl) ? next : undefined;
}

/** True when `target`, resolved against APP_URL, stays on APP_URL's origin. */
export function sameOrigin(target: string, appUrl: string = env().APP_URL): boolean {
  try {
    return new URL(target, appUrl).origin === new URL(appUrl).origin;
  } catch {
    return false;
  }
}

export function signInHref(next = "/"): { href: string; dev: boolean } {
  const e = env();
  const dev = e.NODE_ENV !== "production" && e.XERO_MODE === "fixtures" && !(e.XERO_CLIENT_ID && e.XERO_CLIENT_SECRET);
  return dev ? { href: `/api/dev/login?next=${encodeURIComponent(next)}`, dev } : { href: next === "/" ? "/api/auth/xero/start" : `/api/auth/xero/start?confirm=1&next=${encodeURIComponent(next)}`, dev };
}
