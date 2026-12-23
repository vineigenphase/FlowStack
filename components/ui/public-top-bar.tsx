import Link from "next/link";
import { signInHref } from "@/lib/ui/signin";

/** App UI: the frosted top bar for signed-out pages (landing, pricing, public apps). Same look as the in-app bar. */
export function PublicTopBar({ current }: { current?: "apps" | "pricing" }) {
  const si = signInHref();
  return (
    <header className="top">
      <div className="in">
        <Link className="brand" href="/" aria-label="FlowStack home">
          <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true">
            <rect x="0" y="0" width="14" height="5" fill="currentColor" />
            <rect x="5" y="8.5" width="14" height="5" fill="currentColor" />
            <rect x="10" y="17" width="14" height="5" fill="currentColor" />
          </svg>
          FlowStack
        </Link>
        <nav className="nav" aria-label="Main">
          <Link href="/apps" aria-current={current === "apps" ? "page" : undefined}>
            App directory
          </Link>
          <Link href="/pricing" aria-current={current === "pricing" ? "page" : undefined}>
            Pricing
          </Link>
        </nav>
        <span className="sp" />
        <div className="org">
          <a className="orgb" href={si.href}>
            {si.dev ? "Sign in (local sample data)" : "Connect Xero"}
          </a>
        </div>
      </div>
    </header>
  );
}
