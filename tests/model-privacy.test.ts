/**
 * Value engine §0b: the match model and the value formula stay on the server. No client file imports them, the
 * saved API examples (mocks/) carry results only, and the private constants are not in any client source.
 * The built bundle is checked separately by `pnpm privacy:bundle` (scripts/privacy-bundle.ts) after `next build`.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(tsx?|jsx?)$/.test(e.name)) out.push(p);
  }
  return out;
}
const clientFiles = ["app", "components", "lib"].flatMap((d) => walk(d)).filter((f) => /^\s*["']use client["']/m.test(fs.readFileSync(f, "utf8").slice(0, 400)));
const PRIVATE = /from\s+["'](@\/lib\/(match-model|value|rank|signals|plan)\b[^"']*|@\/catalog\/value\.yaml)["']/;

describe("the model stays on the server", () => {
  it("finds the client files (sanity)", () => expect(clientFiles.length).toBeGreaterThan(5));

  it("no client file imports the match model, the value engine, ranking or signals", () => {
    // `import type` is erased at build, so it ships nothing to the browser.
    const bad = clientFiles.filter((f) => fs.readFileSync(f, "utf8").split("\n").some((l) => !/^\s*import\s+type\b/.test(l) && PRIVATE.test(l)));
    expect(bad).toEqual([]);
  });

  it("no client file names a model weight or a private value constant", () => {
    for (const f of clientFiles) {
      const src = fs.readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/sub_?weights?|scoring_v2|realisation|loadedCost|hourlyCost/i);
      expect(src, f).not.toMatch(/\b55[,_]?000\b/);
    }
  });

  it("the private files are server only (no 'use client')", () => {
    for (const f of [...walk("lib/match-model"), ...walk("lib/value"), ...walk("lib/plan")]) {
      expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/^\s*["']use client["']/m);
    }
  });

  it("saved API examples carry factor levels and £ results, never weights, components or sub-scores", () => {
    if (!fs.existsSync("mocks/lines")) return;
    for (const f of fs.readdirSync("mocks/lines")) {
      const json = fs.readFileSync(path.join("mocks/lines", f), "utf8");
      expect(json, f).not.toMatch(/"(weights|components|sub_weights|subWeights|normalised|contribution)"/);
    }
  });
});
