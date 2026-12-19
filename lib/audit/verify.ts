/**
 * Audit chain check (SECURITY-BUILD §5.1). Recomputes every row's hash in JS from the text Postgres stores, so it
 * doesn't trust the SQL function that wrote it. Finds: an edited row (hash mismatch), a removed or inserted row (link or
 * seq gap), and rows the trigger didn't chain. The first remaining row is the anchor: 'genesis', or the hash of a row
 * deleted after 13 months; compare it with the last monthly export.
 *
 * Tamper-evident, not tamper-proof: someone with the owner role can disable the trigger and rewrite the whole chain.
 * The monthly export to object-locked storage (owner action) is what catches that.
 */
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { adminDb, type Db } from "@/lib/db/client";
import { rowsOf } from "@/lib/db/rows";

export type ChainBreak = { seq: number | null; id: number; problem: "hash" | "link" | "gap" | "unchained" };
export type ChainResult = { ok: boolean; rows: number; anchor: string | null; lastHash: string | null; breaks: ChainBreak[] };

type Row = { id: number; seq: number | null; prev_hash: string | null; hash: string | null; actor: string; action: string; target: string; at: string };

export function rowHash(prev: string, seq: number, actor: string, action: string, target: string, atUtc: string): string {
  return createHash("sha256").update([prev, String(seq), actor, action, target, atUtc].join("|"), "utf8").digest("hex");
}

export function checkRows(rows: Row[]): ChainResult {
  const breaks: ChainBreak[] = [];
  let prev: Row | null = null;
  for (const r of rows) {
    if (r.seq == null || r.hash == null || r.prev_hash == null) {
      breaks.push({ seq: r.seq, id: r.id, problem: "unchained" });
      continue;
    }
    if (rowHash(r.prev_hash, r.seq, r.actor, r.action, r.target, r.at) !== r.hash) breaks.push({ seq: r.seq, id: r.id, problem: "hash" });
    if (prev?.seq != null) {
      if (r.seq !== prev.seq + 1) breaks.push({ seq: r.seq, id: r.id, problem: "gap" });
      else if (r.prev_hash !== prev.hash) breaks.push({ seq: r.seq, id: r.id, problem: "link" });
    }
    prev = r;
  }
  const chained = rows.filter((r) => r.seq != null);
  return {
    ok: breaks.length === 0,
    rows: rows.length,
    anchor: chained[0]?.prev_hash ?? null,
    lastHash: chained.at(-1)?.hash ?? null,
    breaks,
  };
}

export async function verifyAuditChain(db?: Db): Promise<ChainResult> {
  db ??= await adminDb();
  const res = await db.execute(sql`
    select id, seq, prev_hash, hash, actor, action, target::text as target,
           to_char(at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from audit_log order by seq asc nulls last, id asc`);
  const rows = rowsOf<Row>(res).map((r) => ({
    ...r,
    id: Number(r.id),
    seq: r.seq == null ? null : Number(r.seq),
  }));
  return checkRows(rows);
}
