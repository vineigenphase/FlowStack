/** SECURITY-BUILD §2.6: a remote database URL must ask for TLS. Local/empty (PGlite) URLs are fine. */
const LOCAL = /^(localhost|127\.0\.0\.1|::1|\[::1\])$/;

export function dbUrlUsesTls(url: string | undefined): boolean {
  if (!url) return true;
  if (url.startsWith("memory://") || url.startsWith("file:") || !url.includes("://")) return true;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (LOCAL.test(u.hostname)) return true;
  const mode = u.searchParams.get("sslmode");
  return mode === "require" || mode === "verify-full" || mode === "verify-ca";
}
