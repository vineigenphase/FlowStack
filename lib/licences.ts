/**
 * Licence policy (SECURITY-BUILD Phase 4): classify an SPDX expression against security/licences.yaml.
 * Pure functions; scripts/licences-check.ts feeds them `pnpm licenses list --prod --json`.
 */

export type Verdict = "allow" | "review" | "block" | "unknown";
export type Policy = {
  allow: string[];
  review: string[];
  block: string[];
  exceptions: { package: string; licence: string; status: "reviewed" | "pending"; why: string }[];
};
export type Pkg = { name: string; version: string; licence: string };
export type Finding = Pkg & { verdict: Verdict; exception?: Policy["exceptions"][number] };

// Worst last: AND takes the max, OR the min.
const RANK: Record<Verdict, number> = { allow: 0, review: 1, unknown: 2, block: 3 };

export function matches(pattern: string, value: string): boolean {
  return pattern.endsWith("*") ? value.startsWith(pattern.slice(0, -1)) : value === pattern;
}

function classifyId(id: string, p: Policy): Verdict {
  // Block first: "GPL-*" must not be shadowed, and "LGPL-*" doesn't match "GPL-*" (prefix match from the start).
  if (p.block.some((b) => matches(b, id))) return "block";
  if (p.allow.some((a) => matches(a, id))) return "allow";
  if (p.review.some((r) => matches(r, id))) return "review";
  return "unknown";
}

/** "(MIT OR CC0-1.0)", "Apache-2.0 AND LGPL-3.0-or-later", "MIT". Parentheses are only grouping at the top level here. */
export function classify(expr: string, p: Policy): Verdict {
  const e = expr.trim().replace(/^\((.*)\)$/, "$1").trim();
  if (!e) return "unknown";
  if (/ OR /.test(e)) {
    return e.split(/ OR /).map((x) => classify(x, p)).reduce((a, b) => (RANK[a] <= RANK[b] ? a : b));
  }
  if (/ AND /.test(e)) {
    return e.split(/ AND /).map((x) => classify(x, p)).reduce((a, b) => (RANK[a] >= RANK[b] ? a : b));
  }
  return classifyId(e.replace(/\s+WITH\s+.*$/, ""), p);
}

export function check(pkgs: Pkg[], p: Policy): { findings: Finding[]; failures: Finding[]; open: Finding[] } {
  const findings = pkgs.map((pkg) => {
    const verdict = classify(pkg.licence, p);
    const exception = verdict === "allow" ? undefined : p.exceptions.find((x) => matches(x.package, pkg.name));
    return { ...pkg, verdict, exception };
  });
  const failures = findings.filter((f) => f.verdict === "block" || (f.verdict === "unknown" && !f.exception));
  const open = findings.filter((f) => (f.verdict === "review" || f.verdict === "unknown") && f.exception?.status !== "reviewed");
  return { findings, failures, open };
}

/** pnpm 9 `licenses list --json`: { "<licence>": [{ name, versions: [...] }] }. */
export function fromPnpm(json: Record<string, { name: string; versions: string[] }[]>): Pkg[] {
  const out: Pkg[] = [];
  for (const [licence, list] of Object.entries(json)) {
    for (const p of list) for (const version of p.versions) out.push({ name: p.name, version, licence });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}
