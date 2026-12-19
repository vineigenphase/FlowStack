import { NextResponse } from "next/server";
import { handle } from "@/lib/api";
import { log } from "@/lib/log";
import { audit } from "@/lib/audit";
import { env } from "@/lib/env";
import { raiseAlert } from "@/lib/security/alerts";
import { ipKey, rateLimit } from "@/lib/http/rate-limit";

export const dynamic = "force-dynamic";

const MAX_BYTES = 8_192;
const CSP_AUDIT_SAMPLE_EVERY = 20;

/** Origin + path only: query strings can carry codes or ids, so they're never logged. */
function bare(u: unknown): string | undefined {
  if (typeof u !== "string" || !u) return undefined;
  if (!/^https?:/i.test(u)) return u.slice(0, 40); // "inline", "eval", "self", …
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`.slice(0, 200);
  } catch {
    return undefined;
  }
}

type Raw = Record<string, unknown>;

/** Both report formats: report-uri (`{"csp-report": {...}}`) and the Reporting API (`[{type, body}]`). */
function reportsOf(json: unknown): Raw[] {
  if (Array.isArray(json)) return json.filter((r) => (r as Raw)?.type === "csp-violation").map((r) => ((r as Raw).body ?? {}) as Raw);
  const one = (json as Raw)?.["csp-report"];
  return one && typeof one === "object" ? [one as Raw] : [];
}

/**
 * CSP violation reports (SECURITY-BUILD §2.1). Exempt from the Origin check (browsers send these without one), but
 * rate limited per IP, size-capped, and logged without query strings. Always 204.
 */
export const POST = handle(async (req: Request) => {
  await rateLimit("csp", ipKey(req), req);
  const text = (await req.text()).slice(0, MAX_BYTES);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    return new NextResponse(null, { status: 204 });
  }
  const ownOrigin = (() => {
    try {
      return new URL(env().APP_URL).origin + "/";
    } catch {
      return null;
    }
  })();
  for (const r of reportsOf(json).slice(0, 10)) {
    const csp = {
      directive: String(r["effective-directive"] ?? r.effectiveDirective ?? r["violated-directive"] ?? "").slice(0, 60),
      blocked: bare(r["blocked-uri"] ?? r.blockedURL),
      page: bare(r["document-uri"] ?? r.documentURL),
      source: bare(r["source-file"] ?? r.sourceFile),
      disposition: String(r.disposition ?? "").slice(0, 12),
    };
    log.warn({ csp }, "csp violation");
    // §5.3: a violation raised by our own script (source file on our origin) is a bug or an injection, not extension
    // noise: alert, once an hour per directive.
    if (csp.source && ownOrigin && csp.source.startsWith(ownOrigin)) await raiseAlert("csp_own_script", csp.directive || "unknown", { csp });
    // SECURITY-BUILD §5.1: sampled into the audit log. Anyone can post here and every audit row takes the chain lock,
    // so only 1 in CSP_AUDIT_SAMPLE_EVERY reports is kept (the logs keep them all).
    if (Math.random() * CSP_AUDIT_SAMPLE_EVERY < 1) {
      await audit({ actor: "anonymous", action: "csp.violation", outcome: "failure", reason: csp.directive || "unknown", source: "csp_report", req, detail: { csp, sampled_1_in: CSP_AUDIT_SAMPLE_EVERY } }).catch(() => {});
    }
  }
  return new NextResponse(null, { status: 204 });
});
