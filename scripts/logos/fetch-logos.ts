/**
 * App logos (owner, 23 Dec 2026: we have permission to use each app's own logo from its Xero App Store listing).
 * Reads the local listing captures (data/xero-apps/handoff/enrichment_run/raw, gitignored), downloads each logo once
 * into public/logos/, and writes catalog/logos.json (app id → file). Self-hosted so visitors' browsers never call a
 * third party and the CSP stays 'self'. SVGs with script, event handlers, foreignObject or external references are
 * rejected, and /logos/* is served with a no-script CSP (next.config.ts) in case one is opened directly.
 *
 *   pnpm logos:fetch            fetch missing logos
 *   pnpm logos:fetch --force    fetch every logo again
 */
import fs from "node:fs";
import path from "node:path";
import { apps as catalogApps } from "@/lib/catalog/load";

const RAW = "data/xero-apps/handoff/enrichment_run/raw";
const DIR = "data/xero-apps/directory.json";
const OUT = "public/logos";
const MAP = "catalog/logos.json";
const VENDOR = "catalog/logos-vendor.json";
const MAX_BYTES = 250_000;
const TYPES: Record<string, string> = { "image/svg+xml": "svg", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const force = process.argv.includes("--force");
/** Listing slug → catalogue id where the names differ. */
const ALIASES: Record<string, string> = { "chartmogul-sync": "chartmogul", "lightspeed-restaurant-k-series": "lightspeed" };
/**
 * Catalogue apps whose listing isn't in the UK captures: logo taken from their listing in another Xero App Store
 * region (checked 25 Dec 2026). Same rules as the rest: Xero listing logos only, self-hosted, SVG safety check.
 */
const EXTRA: { id: string; slug: string; listing: string; url: string; color: string }[] = [
  { id: "gusto", slug: "gusto", listing: "https://apps.xero.com/us/app/gusto", url: "https://images.ctfassets.net/8y4on51kf6pi/1UmNe9OC5wEulgEQegbpmE/969b3be62fe419d00d72444578619a09/gusto-logo-image.svg", color: "#F15E4E" },
  { id: "weel", slug: "weel", listing: "https://apps.xero.com/au/app/weel", url: "https://images.ctfassets.net/8y4on51kf6pi/4c4f2845-0dd8-48eb-ac1e-e8abf9078cee/babf414cc2c1258dc2c2de99ed4a2ac6/Weel_lockup_HORZ_REV_sRGB__1_.svg", color: "#407A7D" },
  { id: "pinch", slug: "pinch-payments", listing: "https://apps.xero.com/au/app/pinch-payments", url: "https://images.ctfassets.net/8y4on51kf6pi/pinch-payments-logo-image/9b35810cce10740ed37ddec44997a98f/pinch-payments-logo-image.svg", color: "#311b92" },
];

/** Illustrator leaves hidden <image> placeholders pointing at a local file (e.g. DataSights); they never render, so drop them. */
export function stripHiddenImages(text: string): string {
  return text.replace(/<image\b[^>]*display\s*:\s*none[^>]*?(?:\/>|>\s*<\/image>)/gi, "");
}

type Raw = { slug?: string; name?: string; logo?: { url?: string; hexColor?: string } | null };
type Entry = { id: string; yamlId: string | null; listing?: { slug: string | null } };

export function unsafeSvg(text: string): string | null {
  if (/<script\b/i.test(text)) return "script";
  if (/\son[a-z]+\s*=/i.test(text)) return "event handler";
  if (/<foreignObject\b/i.test(text)) return "foreignObject";
  if (/javascript:/i.test(text)) return "javascript: url";
  // Same-document (#id) and embedded raster (data:image/…) references are fine; anything else could reach out.
  if (/(?:xlink:)?href\s*=\s*["'](?!#|data:im(?:a)?g(?:e)?\/(?:png|jpe?g|gif|webp);base64,)/i.test(text)) return "external reference";
  // Illustrator declares internal entities; only external ones (SYSTEM / PUBLIC) are refused.
  if (/<!ENTITY[^>]*\b(?:SYSTEM|PUBLIC)\b/i.test(text)) return "external entity";
  return null;
}

async function main() {
  if (!fs.existsSync(RAW)) {
    console.error(`${RAW} is missing (local only). Nothing to do; catalog/logos.json is unchanged.`);
    process.exit(1);
  }
  fs.mkdirSync(OUT, { recursive: true });
  const dir = JSON.parse(fs.readFileSync(DIR, "utf8")) as Entry[] | { apps: Entry[] };
  const entries = Array.isArray(dir) ? dir : dir.apps;
  const idsBySlug = new Map<string, string[]>();
  for (const e of entries) {
    const slug = e.listing?.slug;
    if (!slug) continue;
    idsBySlug.set(slug, [...new Set([e.id, `xa-${slug}`, ...(e.yamlId ? [e.yamlId] : [])])]);
  }
  // Catalogue apps the directory doesn't link to a listing: match on the listing's exact name (case and punctuation aside).
  const norm = (x: string) => x.toLowerCase().replace(/\b(ltd|limited|inc|app|for xero)\b/g, "").replace(/[^a-z0-9]/g, "");
  const catalogByName = new Map(catalogApps().map((a) => [norm(a.name), a.id]));
  const map: Record<string, { file: string; color: string | null }> = {};
  const counts = { ok: 0, kept: 0, noLogo: 0, rejected: 0, failed: 0 };
  const jobs: { slug: string; url: string | null; hex: string | null; ids: string[] }[] = [];
  for (const f of fs.readdirSync(RAW).filter((x) => x.endsWith(".json")).sort()) {
    const r = JSON.parse(fs.readFileSync(path.join(RAW, f), "utf8")) as Raw;
    const slug = r.slug ?? f.replace(/\.json$/, "");
    const url = r.logo?.url ? (r.logo.url.startsWith("//") ? `https:${r.logo.url}` : r.logo.url) : null;
    const byName = ALIASES[slug] ?? (r.name ? catalogByName.get(norm(r.name)) : undefined);
    jobs.push({ slug, url, hex: r.logo?.hexColor ?? null, ids: [...(idsBySlug.get(slug) ?? [`xa-${slug}`]), ...(byName ? [byName] : [])] });
  }
  for (const x of EXTRA) jobs.push({ slug: x.slug, url: x.url, hex: x.color, ids: [x.id] });
  for (const { slug, url, hex, ids } of jobs) {
    if (!url || !/^https:\/\/images\.ctfassets\.net\//.test(url)) {
      counts.noLogo++;
      continue;
    }
    const existing = fs.readdirSync(OUT).find((x) => x.startsWith(`${slug}.`));
    let file = existing ?? null;
    if (!existing || force) {
      try {
        const res = await fetch(url, { headers: { "user-agent": "FlowStack-logo-fetch" } });
        const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
        const ext = TYPES[type];
        let buf = Buffer.from(await res.arrayBuffer());
        if (!res.ok || !ext || buf.length > MAX_BYTES) {
          counts.failed++;
          continue;
        }
        if (ext === "svg") buf = Buffer.from(stripHiddenImages(buf.toString("utf8")), "utf8");
        if (ext === "svg" && unsafeSvg(buf.toString("utf8"))) {
          counts.rejected++;
          continue;
        }
        if (existing && existing !== `${slug}.${ext}`) fs.rmSync(path.join(OUT, existing));
        file = `${slug}.${ext}`;
        fs.writeFileSync(path.join(OUT, file), buf);
        counts.ok++;
      } catch {
        counts.failed++;
        continue;
      }
    } else counts.kept++;
    const color = /^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex : null;
    for (const id of ids) map[id] ??= { file: file!, color };
  }
  // Apps with no Xero listing: logos from the company's own site, committed under public/logos/vendor-*, kept here.
  const vendor = JSON.parse(fs.readFileSync(VENDOR, "utf8")) as { logos: Record<string, { file: string; color: string | null }> };
  for (const [id, v] of Object.entries(vendor.logos)) map[id] ??= { file: v.file, color: v.color };
  const sorted = Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(MAP, JSON.stringify({ source: "Each app's Xero App Store listing logo (owner has permission to use them, 23 Dec 2026)", logos: sorted }, null, 1) + "\n");
  console.log(`logos: ${counts.ok} fetched, ${counts.kept} kept, ${counts.noLogo} without a logo, ${counts.rejected} rejected SVGs, ${counts.failed} failed; ${Object.keys(sorted).length} app ids mapped`);
}

if (process.argv[1]?.includes("fetch-logos")) await main();
