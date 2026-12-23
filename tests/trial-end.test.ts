import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { trialHasEnded } from "@/lib/plan";

/** Owner, 23 Dec 2026: an ended trial goes straight to choosing a plan, enforced on the server. */
const now = new Date("2027-01-10T12:00:00Z");
const past = new Date("2027-01-05T00:00:00Z");
const future = new Date("2027-01-20T00:00:00Z");
const org = (o: Partial<Parameters<typeof trialHasEnded>[0]> = {}) => ({ plan: "trial" as const, designPartner: false, sample: false, trialEndsAt: past, ...o });

describe("trial end", () => {
  it("ends once trial_ends_at has passed", () => {
    expect(trialHasEnded(org(), null, now)).toBe(true);
    expect(trialHasEnded(org({ trialEndsAt: future }), null, now)).toBe(false);
    expect(trialHasEnded(org({ trialEndsAt: now }), null, now)).toBe(true);
  });
  it("never ends without an end date, or once paid, a design partner, sample or group", () => {
    expect(trialHasEnded(org({ trialEndsAt: null }), null, now)).toBe(false);
    expect(trialHasEnded(org(), "active", now)).toBe(false);
    expect(trialHasEnded(org(), "trialing", now)).toBe(false);
    expect(trialHasEnded(org({ designPartner: true }), null, now)).toBe(false);
    expect(trialHasEnded(org({ sample: true }), null, now)).toBe(false);
    expect(trialHasEnded(org({ plan: "group" }), null, now)).toBe(false);
    expect(trialHasEnded(org({ plan: "business" }), null, now)).toBe(false);
  });
  it("a cancelled subscription after the trial is back to choosing a plan", () => {
    expect(trialHasEnded(org(), "canceled", now)).toBe(true);
  });

  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  const rel = (f: string) => f.split(path.sep).join("/");

  it("every org data API route refuses an ended trial (only billing, settings, export and disconnect stay open)", () => {
    const OPEN = ["app/api/orgs/[org]/subscription/", "app/api/orgs/[org]/settings/", "app/api/orgs/[org]/export/", "app/api/orgs/[org]/disconnect/"];
    const routes = walk("app/api/orgs").map(rel).filter((f) => f.endsWith("route.ts") && !OPEN.some((o) => f.startsWith(o)));
    expect(routes.length).toBeGreaterThan(10);
    expect(routes.filter((f) => !fs.readFileSync(f, "utf8").includes("requireTrialOpen("))).toEqual([]);
  });

  it("every org page except billing and settings sends an ended trial to the plan screen", () => {
    const OPEN = ["app/app/[org]/billing/", "app/app/[org]/settings/"];
    const pages = walk("app/app/[org]").map(rel).filter((f) => f.endsWith("page.tsx") && !OPEN.some((o) => f.startsWith(o)));
    expect(pages.length).toBeGreaterThanOrEqual(8);
    expect(pages.filter((f) => !fs.readFileSync(f, "utf8").includes("redirectIfTrialEnded(org)"))).toEqual([]);
  });
});
