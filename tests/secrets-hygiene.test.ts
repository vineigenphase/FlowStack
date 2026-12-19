/** SECURITY-BUILD §3 secrets: .env* never committed (only .env.example, with placeholders). gitleaks runs in CI (Phase 4). */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";

describe("secrets stay out of the repo", () => {
  it(".gitignore covers every .env file except .env.example", () => {
    const g = fs.readFileSync(".gitignore", "utf8").split(/\r?\n/);
    expect(g).toContain(".env*");
    expect(g).toContain("!.env.example");
  });

  it("no .env file other than .env.example is tracked", () => {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n").filter((f) => /(^|\/)\.env/.test(f));
    expect(tracked).toEqual([".env.example"]);
  });

  it(".env.example holds placeholders, not secrets or real database URLs", () => {
    const s = fs.readFileSync(".env.example", "utf8");
    expect(s).not.toMatch(/\b(sk|rk)_(live|test)_[A-Za-z0-9]{8,}/);
    expect(s).not.toMatch(/sk-ant-[A-Za-z0-9_-]{10,}/);
    expect(s).not.toMatch(/postgres(ql)?:\/\/[^\s@]+:[^\s@]+@[^\s/]*neon\.tech/);
    expect(s).not.toMatch(/-----BEGIN [A-Z ]*PRIVATE KEY-----/);
  });
});
