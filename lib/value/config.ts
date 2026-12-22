/**
 * Value engine §2: the private value constants (catalog/value.yaml), read on the server only.
 * Nothing here may reach a client component or an API response (tests/model-privacy.test.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { parse } from "yaml";
import { z } from "zod";

const N = z.number().finite().nonnegative();
const Minutes = z.object({ manual_journal: N, bill: N, sales_invoice: N, bank_line: N, recurring_schedule_month: N, overdue_contact_month: N });
export type SignalKey = "manual_journal" | "bill" | "sales_invoice" | "bank_line" | "recurring_schedule" | "overdue_contact";

export const ValueFile = z.object({
  cost: z.object({
    salary_gbp: N, employer_ni_rate: N, employer_ni_threshold_gbp: N, pension_rate: N, overhead_rate: N,
    weeks_per_year: N, holiday_weeks: N, sickness_training_weeks: N, hours_per_week: N,
  }),
  realisation: z.number().min(0).max(1),
  seats: z.number().int().positive(),
  hours: z.object({
    minutes: Minutes,
    cap_per_account_month: N,
    saved_floor: z.number().min(0).max(1),
    round_to: z.number().positive(),
    trends: z.record(z.string(), z.array(z.enum(["manual_journal", "bill", "sales_invoice", "bank_line", "recurring_schedule", "overdue_contact"]))).default({}),
  }),
  manual_journals: z.object({
    flag_min_count_12m: z.number().int().positive(),
    recurring_min_months: z.number().int().positive(),
    history_sample_per_account: z.number().int().nonnegative(),
    history_cap_per_sync: z.number().int().nonnegative(),
    refresh_days: z.number().nonnegative(),
  }),
  headcount: z.object({ min_fte: N }),
  collection: z.object({ dso_excess_days: N, cost_of_capital: N, target_dso_days: N }),
});
export type ValueConfig = z.infer<typeof ValueFile> & { derived: { loadedCost: number; hoursPerYear: number; hourlyCost: number } };

export function derive(v: z.infer<typeof ValueFile>): ValueConfig {
  const c = v.cost;
  const loadedCost = c.salary_gbp + c.employer_ni_rate * Math.max(0, c.salary_gbp - c.employer_ni_threshold_gbp) + c.pension_rate * c.salary_gbp + c.overhead_rate * c.salary_gbp;
  const hoursPerYear = (c.weeks_per_year - c.holiday_weeks - c.sickness_training_weeks) * c.hours_per_week;
  return { ...v, derived: { loadedCost, hoursPerYear, hourlyCost: loadedCost / hoursPerYear } };
}

let cached: ValueConfig | null = null;
export function valueConfig(): ValueConfig {
  if (!cached) cached = derive(ValueFile.parse(parse(fs.readFileSync(path.join(process.cwd(), "catalog", "value.yaml"), "utf8"))));
  return cached;
}
