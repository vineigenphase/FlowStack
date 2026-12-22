/** Display helpers for the server-rendered pages. en-GB, pounds, London time. */
export const gbp = (n: number) => {
  const s = `£${Math.abs(Math.round(n)).toLocaleString("en-GB")}`;
  return n < 0 ? `(${s})` : s;
};
export const pct = (share: number | null | undefined) =>
  share == null ? "" : share < 0.001 && share > 0 ? "<0.1%" : `${(share * 100).toFixed(1)}%`;
export const when = (d: Date | string) =>
  new Date(d).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });
export const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", dateStyle: "medium" });

export const STATE_LABEL: Record<string, string> = {
  flagged: "Look at this",
  covered: "Covered by an app you use",
  fine: "Fine",
  marked_fine: "You said no app is needed",
  snoozed: "Hidden for now (you said not now)",
  queued: "Being checked",
};
export const KIND_LABEL = { pl: "Profit and loss", bs: "Balance sheet", cf: "Cash flow", trend: "Trend over 12 months" } as const;
export type Kind = keyof typeof KIND_LABEL;
/** Statement pages: P&L, balance sheet, cash flow. Trends have no statement page (they show on the summary and line pages). */
export const isKind = (k: string): k is Exclude<Kind, "trend"> => k in KIND_LABEL && k !== "trend";
export const lineHref = (org: string, lineKey: string) => `/app/${org}/lines/${encodeURIComponent(lineKey)}`;

/**
 * Value engine display rules: under £1,000 to the nearest £10; £1,000–£9,999 as £x.xk; £10,000+ to the nearest £1k.
 * Contains no model constants: only rounding.
 */
export const gbpValue = (n: number) => {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a < 1_000) {
    const r = Math.round(a / 10) * 10;
    return r >= 1_000 ? `${sign}£1.0k` : `${sign}£${r}`;
  }
  if (a < 10_000) {
    const k = Math.round(a / 100) / 10;
    return k >= 10 ? `${sign}£10k` : `${sign}£${k.toFixed(1)}k`;
  }
  return `${sign}£${Math.round(a / 1_000).toLocaleString("en-GB")}k`;
};
/** Hours a month, e.g. "12.5 h/mo". */
export const hoursMonth = (h: number) => `${Number.isInteger(h) ? h : h.toFixed(1)} h/mo`;
/** Match as a whole percentage, e.g. "83%". */
export const matchPct = (m: number) => `${Math.round(m)}%`;
export const LEVEL_LABEL = ["Low", "Fair", "Good", "Strong"] as const;
export const FACTOR_LABEL = { line_size: "Size of the line", job_fit: "Fit with your stack and the job", quality: "Quality", price_fit: "Price" } as const;
