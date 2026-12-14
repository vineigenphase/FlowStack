/**
 * /admin/audit (SECURITY-BUILD §5.1): the audit log with filters, newest first. Admins see a user's email in place of
 * their id and nothing more personal: IP hashes and browser family are left out of the view.
 */
import { and, desc, eq, gte, inArray, like, lt, sql, type SQL } from "drizzle-orm";
import { auditLog, users } from "@/db/schema";
import { adminDb } from "@/lib/db/client";

export const AUDIT_PAGE = 100;

export type AuditFilters = { action?: string; actor?: string; org?: string; outcome?: "success" | "failure"; from?: string; to?: string; before?: number };

export type AuditRow = {
  seq: number;
  at: Date;
  actor: string;
  actorEmail: string | null;
  action: string;
  outcome: string | null;
  reason: string | null;
  orgId: string | null;
  source: string | null;
  detail: Record<string, unknown>;
  hash: string;
};

const HIDDEN = new Set(["outcome", "reason", "org_id", "source", "ip_hash", "ua", "request_id"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** "admin:<uuid>" → "<uuid>"; a bare uuid stays; "system", "stripe", "guest:…" have no user. */
const userIdOf = (actor: string) => {
  const id = actor.startsWith("admin:") ? actor.slice(6) : actor;
  return UUID.test(id) ? id : null;
};

export async function auditView(f: AuditFilters): Promise<{ rows: AuditRow[]; next: number | null }> {
  const db = await adminDb();
  const where: SQL[] = [];
  if (f.action) where.push(like(auditLog.action, `${f.action.replace(/[%_\\]/g, (c) => `\\${c}`)}%`));
  if (f.actor) {
    // An email finds that user's rows as themselves or as admin.
    if (f.actor.includes("@")) {
      const [u] = await db.select({ id: users.id }).from(users).where(eq(users.email, f.actor.toLowerCase()));
      where.push(u ? inArray(auditLog.actor, [u.id, `admin:${u.id}`]) : sql`false`);
    } else where.push(eq(auditLog.actor, f.actor));
  }
  if (f.org && UUID.test(f.org)) where.push(sql`${auditLog.target}->>'org_id' = ${f.org}`);
  if (f.outcome) where.push(sql`${auditLog.target}->>'outcome' = ${f.outcome}`);
  if (isDate(f.from)) where.push(gte(auditLog.at, new Date(`${f.from}T00:00:00Z`)));
  if (isDate(f.to)) where.push(lt(auditLog.at, new Date(new Date(`${f.to}T00:00:00Z`).getTime() + 86_400_000)));
  if (f.before) where.push(lt(auditLog.seq, f.before));

  const raw = await db
    .select()
    .from(auditLog)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(auditLog.seq))
    .limit(AUDIT_PAGE + 1);
  const page = raw.slice(0, AUDIT_PAGE);

  const ids = [...new Set(page.map((r) => userIdOf(r.actor)).filter((x): x is string => !!x))];
  const emails = new Map(
    ids.length ? (await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, ids))).map((u) => [u.id, u.email]) : [],
  );

  const rows = page.map((r) => {
    const t = (r.target ?? {}) as Record<string, unknown>;
    const uid = userIdOf(r.actor);
    return {
      seq: r.seq ?? 0,
      at: r.at,
      actor: r.actor,
      actorEmail: uid ? (emails.get(uid) ?? null) : null,
      action: r.action,
      outcome: typeof t.outcome === "string" ? t.outcome : null,
      reason: typeof t.reason === "string" ? t.reason : null,
      orgId: typeof t.org_id === "string" ? t.org_id : null,
      source: typeof t.source === "string" ? t.source : null,
      detail: Object.fromEntries(Object.entries(t).filter(([k]) => !HIDDEN.has(k))),
      hash: r.hash ?? "",
    };
  });
  return { rows, next: raw.length > AUDIT_PAGE ? (page.at(-1)?.seq ?? null) : null };
}
