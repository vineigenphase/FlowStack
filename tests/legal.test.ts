/** SECURITY-BUILD §6: privacy and terms pages exist, are marked DRAFT, are linked, and the sub-processor list is one list. */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { PROCESSORS } from "@/lib/legal/processors";
import { subprocessorsMarkdown } from "../scripts/subprocessors-doc";

const read = (p: string) => fs.readFileSync(p, "utf8");

describe("legal pages", () => {
  it("/privacy and /terms show the DRAFT notice", () => {
    for (const p of ["app/privacy/page.tsx", "app/terms/page.tsx"]) expect(read(p)).toContain("<DraftNotice />");
    expect(read("components/legal.tsx")).toContain("DRAFT, NOT LEGAL ADVICE");
  });

  it("the privacy page has the sub-processors anchor and renders the shared list", () => {
    const src = read("app/privacy/page.tsx");
    expect(src).toContain('id="processors"');
    expect(src).toContain("PROCESSORS.map");
  });

  it("are linked from /connect, the landing page and the app and practice footers", () => {
    for (const p of ["app/connect/page.tsx", "components/landing.tsx", "app/app/[org]/layout.tsx", "app/practice/[firm]/layout.tsx"]) {
      expect(read(p), p).toContain("<LegalLinks />");
    }
    expect(read("components/legal.tsx")).toMatch(/href="\/privacy".*href="\/privacy#processors".*href="\/terms"/s);
  });
});

describe("sub-processors", () => {
  it("lists every one the build plan names, each with purpose, data and region", () => {
    const names = PROCESSORS.map((p) => p.name);
    for (const n of ["Vercel", "Neon", "Stripe", "Sentry", "Anthropic", "Email provider", "Tavily"]) expect(names).toContain(n);
    for (const p of PROCESSORS) for (const k of ["purpose", "data", "region", "transfer"] as const) expect(p[k].length, `${p.name}.${k}`).toBeGreaterThan(1);
  });

  it("the database and app hosting are in London (S9)", () => {
    expect(PROCESSORS.find((p) => p.name === "Neon")!.region).toMatch(/London/);
    expect(PROCESSORS.find((p) => p.name === "Vercel")!.region).toMatch(/lhr1/);
    expect(JSON.parse(read("vercel.json")).regions).toEqual(["lhr1"]);
  });

  it("docs/security/sub-processors.md is up to date (run pnpm subprocessors:doc)", () => {
    expect(read("docs/security/sub-processors.md").replace(/\r\n/g, "\n")).toBe(subprocessorsMarkdown());
  });
});

describe("DPA template", () => {
  it("exists and is marked DRAFT", () => {
    expect(read("docs/legal/dpa-template.md")).toContain("DRAFT, NOT LEGAL ADVICE");
  });
});
