/**
 * Value engine §0b: after `next build`, scan the browser bundle (.next/static) for anything that would let someone
 * rebuild the private model: the salary/realisation constants, the hours-a-year figure, and weight names or
 * factor-name/number pairs. Exits 1 with the file and the match (never more than 80 characters around it).
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = ".next/static";
if (!fs.existsSync(ROOT)) {
  console.error(`${ROOT} not found: run \`pnpm build\` first.`);
  process.exit(2);
}
const CHECKS: [string, RegExp][] = [
  ["salary constant", /\b55e3\b|\b55000\b/],
  ["realisation constant", /realisation/i],
  ["hours a year", /\b1702\.5\b|\b41\.5\b/],
  ["weight names", /sub_?weights?|scoring_v2|\bweights\b\s*:/i],
  ["factor = number", /\b(line_size|job_fit|price_fit|integration_fit|category_match|function_match|keyword_match|industry_fit|rating_score|volume_score)["']?\s*:\s*0?\.\d/],
];
const files: string[] = [];
const walk = (d: string) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(js|css|json|html)$/.test(e.name)) files.push(p);
  }
};
walk(ROOT);
let bad = 0;
for (const f of files) {
  const src = fs.readFileSync(f, "utf8");
  for (const [label, re] of CHECKS) {
    const m = re.exec(src);
    if (m) {
      bad++;
      console.error(`${f}: ${label}: …${src.slice(Math.max(0, m.index - 30), m.index + 50).replace(/\s+/g, " ")}…`);
    }
  }
}
console.log(`privacy:bundle: ${files.length} files scanned, ${bad} finding(s)`);
process.exit(bad ? 1 : 0);
