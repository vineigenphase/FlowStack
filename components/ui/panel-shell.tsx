"use client";

/**
 * App UI (brief 23 Dec 2026): the drawer frame for the app panel and quote panel. Takes focus when it opens, keeps
 * Tab inside, closes on Esc or the scrim (both go to closeHref, a real link), and gives focus back on close.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

export function PanelShell({ label, closeHref, children }: { label: string; closeHref: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  // Rendered into <body> (inside a .ui wrapper for the styles), so no stacking context or frosted sheet traps it.
  const client = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  useEffect(() => {
    if (!ref.current) return;
    const back = document.activeElement as HTMLElement | null;
    const el = ref.current;
    el.focus();
    const items = () => [...el.querySelectorAll<HTMLElement>('a[href],button:not([disabled]),input,select,textarea,[tabindex]:not([tabindex="-1"])')];
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        router.push(closeHref, { scroll: false });
        return;
      }
      if (e.key !== "Tab") return;
      const f = items();
      if (!f.length) return;
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      back?.focus?.();
    };
  }, [closeHref, router, client]);
  if (!client) return null;
  return createPortal(
    <div className="ui ui-overlay">
      <Link className="scrim" href={closeHref} scroll={false} aria-label="Close panel" tabIndex={-1} />
      <div className="pnl" role="dialog" aria-modal="true" aria-label={label} ref={ref} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
