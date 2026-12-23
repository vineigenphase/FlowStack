import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { unsafeSvg } from "../scripts/logos/fetch-logos";

/** App logos from each app's Xero listing (owner has permission, 23 Dec 2026), self-hosted under public/logos. */
describe("app logos", () => {
  const map = JSON.parse(fs.readFileSync("catalog/logos.json", "utf8")).logos as Record<string, { file: string }>;

  it("every mapped logo file exists, is small and has a safe name", () => {
    for (const { file } of Object.values(map)) {
      expect(file).toMatch(/^[a-z0-9-]+\.(svg|png|jpg|webp)$/);
      expect(fs.statSync(`public/logos/${file}`).size).toBeLessThan(250_000);
    }
  });

  it("no stored SVG can run script or reach out", () => {
    const svgs = fs.readdirSync("public/logos").filter((f) => f.endsWith(".svg"));
    expect(svgs.filter((f) => unsafeSvg(fs.readFileSync(`public/logos/${f}`, "utf8")) !== null)).toEqual([]);
  });

  it("the SVG filter rejects the dangerous cases and allows the harmless ones", () => {
    expect(unsafeSvg('<svg><script>alert(1)</script></svg>')).toBe("script");
    expect(unsafeSvg('<svg onload="x()"></svg>')).toBe("event handler");
    expect(unsafeSvg("<svg><foreignObject/></svg>")).toBe("foreignObject");
    expect(unsafeSvg('<svg><image href="https://evil.example/x.png"/></svg>')).toBe("external reference");
    expect(unsafeSvg('<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg/>')).toBe("external entity");
    expect(unsafeSvg('<svg><image xlink:href="data:image/png;base64,AAAA"/><use href="#a"/></svg>')).toBeNull();
    expect(unsafeSvg('<!DOCTYPE svg [<!ENTITY ns_svg "http://www.w3.org/2000/svg">]><svg/>')).toBeNull();
  });

  it("/logos is served with a no-script CSP", () => {
    expect(fs.readFileSync("next.config.ts", "utf8")).toMatch(/source: "\/logos\/:file\*"[\s\S]*default-src 'none'[\s\S]*sandbox/);
  });
});
