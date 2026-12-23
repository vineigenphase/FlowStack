/**
 * App UI (brief 23 Dec 2026) atoms: AppLogo (initials tile until logos have a licensed source), StatusChip,
 * MappingTag and the lock icon. Server-safe, no state.
 */
import { STATE_LABEL } from "@/lib/ui/format";

export function AppLogo({ name, size }: { name: string; size?: "s" | "xl" }) {
  const init = name
    .replace(/[^A-Za-z0-9 ]/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");
  return (
    <span className={size ? `lg ${size}` : "lg"} aria-hidden="true">
      {init || "?"}
    </span>
  );
}

/** "Look at this" (blue dot), "Covered" (green), "Being checked" (dashed), anything else neutral; always words. */
export function StatusChip({ state, short }: { state: string; short?: boolean }) {
  if (state === "flagged") return <span className="rec">{short ? "Look at this" : STATE_LABEL.flagged}</span>;
  if (state === "covered") return <span className="rec inb">{short ? "Covered" : STATE_LABEL.covered}</span>;
  if (state === "queued") return <span className="stt chk">Being checked</span>;
  if (state === "fine") return <span className="mut">Fine</span>;
  return <span className="rec o">{short && state === "marked_fine" ? "No app needed" : short && state === "snoozed" ? "Not now" : (STATE_LABEL[state] ?? state)}</span>;
}

export function MappingTag({ kind }: { kind: "reviewed" | "fixed" | "researched" }) {
  const label = { reviewed: "Reviewed", fixed: "Fixed by us", researched: "Researched" }[kind];
  return <span className={`mtag ${kind === "reviewed" ? "rev" : kind === "fixed" ? "fix" : "researched"}`}>{label}</span>;
}

export function LockIcon({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function SampleTag() {
  return <span className="stt smp">sample</span>;
}
