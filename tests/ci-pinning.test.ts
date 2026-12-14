/** SECURITY-BUILD Phase 4: every GitHub Action is pinned to a full commit SHA, and installs use the lockfile. */
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const dir = ".github/workflows";
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));

describe.each(files)("%s", (file) => {
  const src = readFileSync(`${dir}/${file}`, "utf8");

  it("pins every action to a commit SHA", () => {
    const uses = [...src.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1] ?? "");
    const unpinned = uses.filter((u) => !u.startsWith("./") && !/@[0-9a-f]{40}$/.test(u));
    expect(unpinned).toEqual([]);
  });

  it("installs with the frozen lockfile", () => {
    for (const m of src.matchAll(/pnpm install[^\n]*/g)) expect(m[0]).toContain("--frozen-lockfile");
  });
});
