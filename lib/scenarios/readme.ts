/** ENGINE-V2 Phase 4: the generated "numbers" half of each scenario README. */
import type { Built, ScenarioSpec } from "./model";
import { LAST_I, monthLabel } from "./model";

const gbp = (n: number) => `£${Math.round(n).toLocaleString("en-GB")}`;

export function readmeNumbers(spec: ScenarioSpec, b: Built): string {
  const cols = [0, 3, 6, 9, LAST_I];
  const head = `| Account | ${cols.map(monthLabel).join(" | ")} |\n|---|${cols.map(() => "---:").join("|")}|`;
  const pl = spec.accounts.filter((a) => a.pl).map((a) => `| ${a.code} ${a.name} | ${cols.map((i) => gbp(b.plByMonth.get(a.code)![i]!)).join(" | ")} |`);
  const bs = spec.accounts.filter((a) => !a.pl).map((a) => `| ${a.code} ${a.name} | ${cols.map((i) => gbp(b.balByMonth.get(a.code)![i]!)).join(" | ")} |`);
  const bills = [...new Set(spec.bills.map((x) => x.contact))].map((c) => {
    const bs_ = b.bills.filter((x) => x.contact === c);
    return `| ${c} | ${bs_[0]!.account} | ${gbp(bs_[0]!.amount)} | ${bs_.length} | ${bs_[0]!.date} … ${bs_.at(-1)!.date} |`;
  });
  return [
    `**${spec.orgName}**. UK, year end 31 March, books Oct 2025 – Oct 2026. Refresh "now": 4 Nov 2026.`,
    ``,
    `Revenue Apr–Oct 2026 ${gbp(b.totals.revenueYtd)} · net profit ${gbp(b.totals.netProfitYtd)} · bank ${gbp(b.totals.bankOpen)} at 31 Mar 2026 → ${gbp(b.totals.bankClose)} at 31 Oct 2026.`,
    ``,
    `### P&L by month`,
    head,
    ...pl,
    ``,
    `### Balances at month end`,
    head,
    ...bs,
    ``,
    `### Bills (app and supplier spend)`,
    `| Supplier | Account | Amount | Bills | First … last |`,
    `|---|---|---:|---:|---|`,
    ...bills,
    ``,
  ].join("\n");
}
