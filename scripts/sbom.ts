/**
 * `pnpm sbom` (SECURITY-BUILD Phase 4): CycloneDX 1.5 JSON of the production dependencies, written to sbom.cdx.json
 * (or the path given). CI keeps it as a build artifact. Built from `pnpm licenses list --prod` so it needs no extra
 * package; it lists components (purl, version, licence), not the dependency graph.
 */
import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fromPnpm } from "@/lib/licences";

const out = process.argv[2] ?? "sbom.cdx.json";
const pkg = JSON.parse(readFileSync("package.json", "utf8")) as { name: string; version: string };
const raw = execSync("pnpm licenses list --prod --json", { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
const pkgs = fromPnpm(JSON.parse(raw));

const purl = (name: string, version: string) =>
  `pkg:npm/${name.startsWith("@") ? "%40" + name.slice(1) : name}@${version}`;

// SPDX ids we've seen in our tree. CycloneDX validates license.id and expressions against SPDX, so anything else goes
// in as a free-text name (e.g. FSL-1.1-Apache-2.0, which SPDX lists under a different id).
const SPDX = new Set([
  "MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "CC0-1.0", "Unlicense", "BlueOak-1.0.0",
  "Python-2.0", "MPL-2.0", "CC-BY-4.0", "LGPL-3.0-or-later",
]);
const licences = (l: string) => {
  const ids = l.replace(/[()]/g, " ").split(/\s+(?:AND|OR)\s+|\s+/).filter(Boolean);
  if (!ids.every((id) => SPDX.has(id))) return [{ license: { name: l } }];
  return ids.length === 1 ? [{ license: { id: ids[0] } }] : [{ expression: l }];
};

const bom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  serialNumber: `urn:uuid:${randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: { components: [{ type: "application", name: "flowstack scripts/sbom.ts" }] },
    component: { type: "application", name: pkg.name, version: pkg.version, "bom-ref": `${pkg.name}@${pkg.version}` },
  },
  components: pkgs.map((p) => ({
    type: "library",
    name: p.name,
    version: p.version,
    purl: purl(p.name, p.version),
    "bom-ref": purl(p.name, p.version),
    licenses: licences(p.licence),
  })),
};

writeFileSync(out, JSON.stringify(bom, null, 2) + "\n");
console.log(`wrote ${out}: ${bom.components.length} components`);
