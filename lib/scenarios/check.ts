/**
 * ENGINE-V2 Phase 4: compare a run's outcome with scenarios/<id>/expected.yaml (checkOutcome is pure).
 */
import fs from "node:fs";
import path from "node:path";
import { parse as parseYaml } from "yaml";
import { z } from "zod";

export type OutcomeFlag = {
  lineKey: string;
  name: string;
  state: string;
  band: "high" | "medium" | "low";
  ruleId: string | null;
  materiality: number;
  /** The band from materiality alone, before a one-off drop. */
  rawBand: "high" | "medium" | "low";
  oneOff: boolean;
  /** v2 candidates (not in use), best first. */
  candidates: string[];
  /** Apps in use shown on the line. */
  inUse: string[];
  v2: { appId: string; rank: number; match: number; inUse: boolean; components: unknown }[];
};
export type Outcome = {
  flags: OutcomeFlag[];
  queue: { kind: string; ref: Record<string, unknown>; reason: string; priority: string }[];
  apps: { appId: string; state: string | null; present: boolean; cycle: string | null; lastPaid: string | null }[];
};

const Band = z.enum(["high", "medium", "low"]);
const BANDS = { low: 0, medium: 1, high: 2 } as const;

export const Expected = z.object({
  id: z.string(),
  sample: z.literal(true),
  /** The refresh's "now" (books run to the month end before it). */
  now: z.string(),
  must_flag: z
    .array(
      z.object({
        line: z.string(),
        min_band: Band.default("low"),
        /** Every app here must be in the top 3 (order optional). */
        top3_includes: z.array(z.string()).default([]),
        /** At least one of these must be in the top 3. */
        top3_any_of: z.array(z.string()).default([]),
        /** Rank 1 must be one of these. */
        first_any_of: z.array(z.string()).default([]),
        /** Apps that must be shown as in use on the line. */
        in_use: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  /** Candidate checks on a line whatever its state (e.g. a covered sales line still offers A2X). */
  rank_checks: z.array(z.object({ line: z.string(), top3_any_of: z.array(z.string()) })).default([]),
  /** Lines that must not be flagged (any state but "flagged" passes; missing lines pass). */
  must_not_flag: z.array(z.string()).default([]),
  /** No line at all may be flagged high (S7). */
  no_high_flags: z.boolean().default(false),
  one_off: z.array(z.object({ line: z.string(), max_band: Band })).default([]),
  queue: z.array(z.object({ kind: z.string(), ref_includes: z.record(z.string(), z.string()).default({}), reason_includes: z.string().optional() })).default([]),
  /** Queue kinds that must NOT be open. */
  no_queue: z.array(z.string()).default([]),
  apps: z.array(z.object({ app: z.string(), state: z.string().optional(), present: z.boolean().optional() })).default([]),
  /** Apps that must NOT be detected (e.g. Stripe fees netted from payouts never reach a bill). */
  not_detected: z.array(z.string()).default([]),
  /** Lifecycle "Still using X?" questions expected (app is lapsing, still present). */
  lifecycle_questions: z.array(z.string()).default([]),
  min_candidates: z.number().int().default(3),
});
export type Expected = z.infer<typeof Expected>;

export type CheckRow = { check: string; pass: boolean; detail: string; line?: string };

export function checkOutcome(exp: Expected, out: Outcome): CheckRow[] {
  const rows: CheckRow[] = [];
  const flag = (k: string) => out.flags.find((f) => f.lineKey === k);
  const top3 = (f: OutcomeFlag) => f.candidates.slice(0, 3);

  for (const m of exp.must_flag) {
    const f = flag(m.line);
    if (!f) {
      rows.push({ check: `${m.line} flagged`, pass: false, detail: "line not produced", line: m.line });
      continue;
    }
    rows.push({ check: `${m.line} flagged ≥ ${m.min_band}`, pass: f.state === "flagged" && BANDS[f.band] >= BANDS[m.min_band], detail: `${f.state} ${f.band} (${f.ruleId ?? "no rule"})`, line: m.line });
    if (f.state !== "flagged") continue;
    rows.push({ check: `${m.line} has ≥ ${exp.min_candidates} candidates`, pass: f.candidates.length >= exp.min_candidates, detail: `${f.candidates.length}: ${top3(f).join(", ")}`, line: m.line });
    for (const a of m.top3_includes) rows.push({ check: `${m.line} top 3 includes ${a}`, pass: top3(f).includes(a), detail: top3(f).join(", "), line: m.line });
    if (m.top3_any_of.length) rows.push({ check: `${m.line} top 3 has one of ${m.top3_any_of.join("/")}`, pass: top3(f).some((a) => m.top3_any_of.includes(a)), detail: top3(f).join(", "), line: m.line });
    if (m.first_any_of.length) rows.push({ check: `${m.line} rank 1 is one of ${m.first_any_of.join("/")}`, pass: m.first_any_of.includes(f.candidates[0] ?? ""), detail: f.candidates[0] ?? "(none)", line: m.line });
    for (const a of m.in_use) rows.push({ check: `${m.line} shows ${a} in use`, pass: f.inUse.includes(a), detail: f.inUse.join(", ") || "(none)", line: m.line });
  }
  for (const r of exp.rank_checks) {
    const f = flag(r.line);
    rows.push({ check: `${r.line} top 3 has one of ${r.top3_any_of.join("/")}`, pass: Boolean(f) && top3(f!).some((a) => r.top3_any_of.includes(a)), detail: f ? `${f.state}: ${top3(f).join(", ")}` : "line not produced", line: r.line });
  }
  for (const k of exp.must_not_flag) {
    const f = flag(k);
    rows.push({ check: `${k} not flagged`, pass: f?.state !== "flagged", detail: f ? `${f.state} ${f.band} (${f.ruleId ?? "no rule"})` : "line not produced", line: k });
  }
  if (exp.no_high_flags) {
    const high = out.flags.filter((f) => f.state === "flagged" && f.band === "high");
    rows.push({ check: "no line flagged high", pass: high.length === 0, detail: high.map((f) => f.lineKey).join(", ") || "none" });
  }
  for (const o of exp.one_off) {
    const f = flag(o.line);
    rows.push({ check: `${o.line} has a one-off note`, pass: Boolean(f?.oneOff), detail: f ? `one-off ${f.oneOff}` : "line not produced", line: o.line });
    if (!f) continue;
    const dropped = f.rawBand === "low" ? f.band === "low" : BANDS[f.band] === BANDS[f.rawBand] - 1;
    rows.push({ check: `${o.line} band dropped one step (≤ ${o.max_band})`, pass: dropped && BANDS[f.band] <= BANDS[o.max_band], detail: `${f.rawBand} → ${f.band}`, line: o.line });
  }
  for (const q of exp.queue) {
    const hit = out.queue.some(
      (i) =>
        i.kind === q.kind &&
        Object.entries(q.ref_includes).every(([k, v]) => String(i.ref[k] ?? "").toLowerCase().includes(v.toLowerCase())) &&
        (!q.reason_includes || i.reason.toLowerCase().includes(q.reason_includes.toLowerCase())),
    );
    const same = out.queue.filter((i) => i.kind === q.kind).map((i) => i.reason);
    rows.push({ check: `queue item ${q.kind}${q.reason_includes ? ` about "${q.reason_includes}"` : ""}`, pass: hit, detail: same.join("; ") || "none of that kind" });
  }
  for (const k of exp.no_queue) {
    const n = out.queue.filter((i) => i.kind === k).length;
    rows.push({ check: `no open ${k} queue item`, pass: n === 0, detail: `${n} open` });
  }
  for (const a of exp.apps) {
    const d = out.apps.find((x) => x.appId === a.app);
    const ok = Boolean(d) && (a.state === undefined || d!.state === a.state) && (a.present === undefined || d!.present === a.present);
    rows.push({ check: `app ${a.app}${a.state ? ` is ${a.state}` : ""}${a.present !== undefined ? (a.present ? ", counts as cover" : ", not cover") : ""}`, pass: ok, detail: d ? `${d.state}, present ${d.present}, last paid ${d.lastPaid}` : "not detected" });
  }
  for (const app of exp.not_detected) {
    const d = out.apps.find((x) => x.appId === app);
    rows.push({ check: `app ${app} not detected`, pass: !d, detail: d ? `${d.state}, present ${d.present}` : "not detected" });
  }
  for (const app of exp.lifecycle_questions) {
    const d = out.apps.find((x) => x.appId === app);
    rows.push({ check: `"Still using ${app}?" question`, pass: d?.state === "lapsing" && d.present, detail: d ? `${d.state}, present ${d.present}` : "not detected" });
  }
  return rows;
}

/** Scenario ids that have an expected.yaml under `root`, sorted. */
export function scenarioIds(root: string): string[] {
  return fs.existsSync(root) ? fs.readdirSync(root).filter((d) => fs.existsSync(path.join(root, d, "expected.yaml"))).sort() : [];
}

export function loadExpected(root: string, id: string): Expected {
  return Expected.parse(parseYaml(fs.readFileSync(path.join(root, id, "expected.yaml"), "utf8")));
}

/**
 * Which data a run ranked from. Rankings (top 3, rank 1) depend on the app database, which is expected to change;
 * the golden answers name catalogue apps only. Printed with every report so a failure after a data change is
 * attributed to the data, not guessed at.
 */
export function dataVersion(root = process.cwd()): string {
  const read = (p: string) => (fs.existsSync(path.join(root, p)) ? fs.readFileSync(path.join(root, p), "utf8") : null);
  const listings = read("data/xero-apps/listings.json");
  const meta = listings ? (JSON.parse(listings) as { asOf?: string; listings?: unknown[] }) : null;
  const apps = read("catalog/apps.yaml");
  const catalogue = apps ? (parseYaml(apps) as unknown[]).length : 0;
  return `app database ${meta ? `as of ${meta.asOf ?? "?"}, ${meta.listings?.length ?? 0} listings` : "missing"} · catalogue ${catalogue} apps`;
}

/** Plain-text table of one scenario's checks, with the v2 trace for each failing line. */
export function report(id: string, rows: CheckRow[], out: Outcome, verbose = false): string {
  const lines = [`${rows.every((r) => r.pass) ? "PASS" : "FAIL"}  ${id}  (${rows.filter((r) => r.pass).length}/${rows.length})`];
  if (!rows.every((r) => r.pass)) lines.push(`  ranked from: ${dataVersion()}`);
  for (const r of rows) if (verbose || !r.pass) lines.push(`  ${r.pass ? "ok  " : "FAIL"}  ${r.check.padEnd(58)} ${r.detail}`);
  const failing = [...new Set(rows.filter((r) => !r.pass && r.line).map((r) => r.line!))];
  for (const k of failing) {
    const f = out.flags.find((x) => x.lineKey === k);
    if (!f) continue;
    lines.push(`    trace ${k} (${f.name}): ${f.state} ${f.band}, rule ${f.ruleId ?? "none"}, materiality ${f.materiality}`);
    for (const r of f.v2.slice(0, 5)) {
      const parts = ((r.components as { parts?: { key?: string; name?: string; contribution: number }[] })?.parts ?? []).map((p) => `${p.key ?? p.name}=${p.contribution.toFixed(3)}`).join(" ");
      lines.push(`      #${r.rank} ${r.appId.padEnd(24)} ${r.match.toFixed(3)}${r.inUse ? " (in use)" : ""}  ${parts}`);
    }
  }
  return lines.join("\n");
}
