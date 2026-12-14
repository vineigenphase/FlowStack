/**
 * Every Xero failure as a plain sentence for the finance lead (SECURITY-BUILD §7.5, Xero certification "error
 * handling"). Used by errorText, so whatever a sync run stores and the page shows is one of these, never Xero's raw
 * response. The run id (or the API's request id) is shown next to it as the reference for support.
 *
 * Duck-typed (no imports from client.ts or oauth.ts) so lib/sync/error-text can use it without an import cycle:
 * XeroHttpError has `status` + `endpoint`, XeroLimitError adds `problem` + `retryAfterSeconds`, TokenError has
 * `status` + `code`.
 */
type Shape = { status?: unknown; endpoint?: unknown; code?: unknown; problem?: unknown; retryAfterSeconds?: unknown; message?: unknown; name?: unknown };

export const XERO_MESSAGES = {
  reconnect: "Xero no longer lets FlowStack read this business (it was disconnected in Xero, or not used for 60 days). Reconnect Xero to carry on.",
  noConnection: "This business isn't connected to Xero. Connect Xero to refresh it.",
  forbidden: "Your Xero user can't see this report. Ask your Xero admin for the Standard or Adviser role, then refresh.",
  notFound: "Xero couldn't find this organisation. It may have been removed from Xero. Reconnect Xero to carry on.",
  dayLimit: "Xero's daily limit for this business is used up. Try again tomorrow.",
  rateLimit: "Xero is limiting how fast we can read right now. Try again in a few minutes.",
  xeroDown: "Xero is having problems right now. Try again in a few minutes.",
  network: "We couldn't reach Xero. Try again in a few minutes.",
  badRequest: "Xero didn't accept our request. We've been told and will look into it.",
  unknown: "Something went wrong reading Xero. We've been told and will look into it.",
} as const;

export type XeroMessageKey = keyof typeof XERO_MESSAGES;

/** The message key for a Xero-related error, or null when the error isn't from Xero (left to errorText). */
export function xeroErrorKey(e: unknown): XeroMessageKey | null {
  const x = (e ?? {}) as Shape;
  const msg = typeof x.message === "string" ? x.message : "";
  // TokenError: the token endpoint refused (invalid_grant = disconnected in Xero, or 60 days unused).
  if (typeof x.code === "string" && typeof x.status === "number" && msg.startsWith("Xero token endpoint")) {
    return x.code === "invalid_grant" ? "reconnect" : x.status >= 500 ? "xeroDown" : "reconnect";
  }
  if (msg === "No active Xero connection for this org") return "noConnection";
  if (typeof x.status === "number" && typeof x.endpoint === "string") {
    if (typeof x.problem === "string") return x.problem === "day" ? "dayLimit" : "rateLimit";
    const s = x.status;
    if (s === 401) return "reconnect";
    if (s === 403) return "forbidden";
    if (s === 404) return "notFound";
    if (s === 429) return "rateLimit";
    if (s >= 500) return "xeroDown";
    if (s >= 400) return "badRequest";
    return "unknown";
  }
  // fetch failures and our own timeouts on Xero calls.
  if (x.name === "TimeoutError" || msg === "fetch failed") return "network";
  return null;
}

export function xeroMessage(e: unknown): string | null {
  const k = xeroErrorKey(e);
  return k ? XERO_MESSAGES[k] : null;
}
