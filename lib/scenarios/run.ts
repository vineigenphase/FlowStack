/**
 * ENGINE-V2 Phase 4: run one scenario's fixtures through the real refresh on a throwaway in-memory database and
 * collect what the checks compare (flags, v2 rankings, queue items, app lifecycle). Never touches DATABASE_URL.
 */
import path from "node:path";
import { eq } from "drizzle-orm";
import { detectedApps, flags, orgs, recommendationsV2, reviewQueue, statementLines, statements } from "@/db/schema";
import { migrateDb, openDb, setDbForTests, withOrg, type Db } from "@/lib/db/client";
import { FixtureXeroClient } from "@/lib/xero/client";
import { runRefresh } from "@/lib/sync/refresh";
import type { Outcome } from "./check";
import { env } from "@/lib/env";
import { bandOf } from "@/lib/signals/compute";

export const SCENARIO_ROOT = path.resolve(process.cwd(), "scenarios");

/** What one run produced, in the shape the checks read. Shared by the offline and live checks. */
export async function collectOutcome(db: Db, orgId: string, runId: string): Promise<Outcome> {
  // The queue is read on the admin connection, before the tenant transaction (a single-connection test db would deadlock).
  const q = await db.select().from(reviewQueue).where(eq(reviewQueue.orgId, orgId));
  const bands = { high: env().HIGH_BAND, medium: env().MED_BAND };
  return withOrg(orgId, async (tx) => {
    const fs = await tx.select().from(flags).where(eq(flags.runId, runId));
    const names = new Map(
      (
        await tx
          .select({ k: statementLines.lineKey, n: statementLines.name })
          .from(statementLines)
          .innerJoin(statements, eq(statements.id, statementLines.statementId))
          .where(eq(statements.runId, runId))
      ).map((r) => [r.k, r.n]),
    );
    const v2 = await tx.select().from(recommendationsV2);
    const apps = await tx.select().from(detectedApps);
    return {
      flags: fs.map((f) => {
        const ev = f.evidence as Record<string, unknown>;
        const recs = v2.filter((r) => r.flagId === f.id).sort((a, b) => a.rank - b.rank);
        return {
          lineKey: f.lineKey,
          name: names.get(f.lineKey) ?? (f.lineKey.startsWith("trend:") ? f.lineKey : f.lineKey),
          state: f.state,
          band: f.band,
          ruleId: f.ruleId,
          materiality: f.materiality,
          rawBand: bandOf(f.materiality, bands),
          oneOff: Boolean(ev.one_off),
          candidates: recs.filter((r) => !r.inUse).map((r) => r.appId),
          inUse: recs.filter((r) => r.inUse).map((r) => r.appId),
          v2: recs.map((r) => ({ appId: r.appId, rank: r.rank, match: r.match, inUse: r.inUse, components: r.components })),
        };
      }),
      queue: q.filter((i) => i.status === "open").map((i) => ({ kind: i.kind, ref: i.ref as Record<string, unknown>, reason: i.reason, priority: i.priority })),
      apps: apps.map((a) => ({ appId: a.appId, state: a.state, present: a.present, cycle: a.cycle, lastPaid: a.lastPaidDate })),
    };
  });
}

/** Offline: fresh in-memory Postgres, fixtures from scenarios/<id>/fixtures, the real pipeline. */
export async function runOffline(id: string, now: Date, dir = path.join(SCENARIO_ROOT, id, "fixtures")): Promise<Outcome> {
  const h = await openDb("memory://");
  try {
    await migrateDb(h);
    setDbForTests(h);
    const [o] = await h.db.insert(orgs).values({ name: `${id} (sample)`, sample: true, markets: ["UK"] }).returning();
    const client = new FixtureXeroClient(path.basename(dir), o!.id, path.dirname(dir));
    const { runId } = await runRefresh(o!.id, { client, now });
    return await collectOutcome(h.db, o!.id, runId);
  } finally {
    setDbForTests(null);
    await h.close();
  }
}
