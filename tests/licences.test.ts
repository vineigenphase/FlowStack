/** SECURITY-BUILD Phase 4: the licence policy in security/licences.yaml, as lib/licences applies it. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { check, classify, fromPnpm, type Policy } from "@/lib/licences";

const policy = parse(readFileSync("security/licences.yaml", "utf8")) as Policy;

describe("classify", () => {
  it.each([
    ["MIT", "allow"],
    ["BlueOak-1.0.0", "allow"],
    ["Unlicense", "allow"],
    ["MPL-2.0", "review"],
    ["LGPL-3.0-or-later", "review"],
    ["CC-BY-4.0", "review"],
    ["GPL-3.0-only", "block"],
    ["AGPL-3.0-or-later", "block"],
    ["BUSL-1.1", "block"],
    ["SSPL-1.0", "block"],
    ["UNKNOWN", "block"],
    ["UNLICENSED", "block"],
    ["FSL-1.1-Apache-2.0", "unknown"],
    ["", "unknown"],
  ])("%s → %s", (id, verdict) => expect(classify(id, policy)).toBe(verdict));

  it("OR takes the best option, AND the worst part", () => {
    expect(classify("(MIT OR CC0-1.0)", policy)).toBe("allow");
    expect(classify("GPL-2.0-only OR MIT", policy)).toBe("allow");
    expect(classify("Apache-2.0 AND LGPL-3.0-or-later", policy)).toBe("review");
    expect(classify("MIT AND GPL-3.0-only", policy)).toBe("block");
  });

  it("LGPL is not caught by the GPL block", () => expect(classify("LGPL-2.1-only", policy)).toBe("review"));
});

describe("check", () => {
  const pkgs = fromPnpm({
    MIT: [{ name: "react", versions: ["19.0.0"] }],
    "MPL-2.0": [{ name: "lightningcss-linux-x64-gnu", versions: ["1.0.0"] }],
    "GPL-3.0-only": [{ name: "evil", versions: ["1.0.0"] }],
    "WTFPL": [{ name: "odd", versions: ["2.0.0"] }],
    "FSL-1.1-Apache-2.0": [{ name: "sentry", versions: ["0.45.0"] }],
  });

  it("fails blocked and unlisted licences, not ones with an exception", () => {
    const { failures, open } = check(pkgs, policy);
    expect(failures.map((f) => f.name).sort()).toEqual(["evil", "odd"]);
    // Exceptions match by prefix (lightningcss* covers the per-OS binary) and stay open until reviewed.
    expect(open.map((f) => f.name).sort()).toEqual(["lightningcss-linux-x64-gnu", "odd", "sentry"]);
  });

  it("a blocked licence fails even with an exception", () => {
    const p: Policy = { ...policy, exceptions: [...policy.exceptions, { package: "evil", licence: "GPL-3.0-only", status: "reviewed", why: "x" }] };
    expect(check(pkgs, p).failures.map((f) => f.name)).toContain("evil");
  });

  it("a reviewed exception is no longer open", () => {
    const p: Policy = { ...policy, exceptions: policy.exceptions.map((x) => ({ ...x, status: "reviewed" as const })) };
    expect(check(pkgs, p).open.map((f) => f.name)).toEqual(["odd"]);
  });
});
