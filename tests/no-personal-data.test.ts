/** Personal addresses stay out of the repo and out of requests to other sites (SECURITY-BUILD §3 secrets, UK GDPR). */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { userAgent } from "@/lib/crawl/fetch";

// Consumer mail domains: a real person's address. Role addresses on our own domain and example.com are fine.
const PERSONAL = /[A-Za-z0-9._%+-]+@(?:gmail|googlemail|outlook|hotmail|live|yahoo|icloud|me|proton|protonmail)\.[a-z.]+/i;

describe("no personal data", () => {
  it("no tracked file holds a personal email address", () => {
    const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
    const hits = files.filter((f) => {
      if (!fs.existsSync(f) || fs.statSync(f).size > 2_000_000) return false;
      return PERSONAL.test(fs.readFileSync(f, "utf8"));
    });
    expect(hits).toEqual([]);
  });

  it("the crawler's User-Agent carries no address unless CRAWL_CONTACT is set", () => {
    expect(userAgent("")).toBe("FlowStackBot/0.1 (+catalogue facts)");
    expect(userAgent("https://flowstack.example/bot")).toContain("contact https://flowstack.example/bot");
  });
});
