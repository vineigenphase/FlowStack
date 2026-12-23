"use client";

/**
 * App UI (brief 23 Dec 2026): the frosted blue top bar with a sliding white indicator under the current page, and
 * the organisation menu (businesses on this login, the real plan, settings, connect another, sign out). Ported from
 * the artifact "FlowStack app (dev)"; the plan is shown, never switched here.
 */
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

type Org = { id: string; name: string; sample: boolean };
const PLAN_LABEL: Record<string, string> = { trial: "Free trial · KPIs only", business: "Business · all statements", group: "Group" };

export function AppTopBar(props: { org: string; name: string; plan: string; sample: boolean; orgs: Org[]; guest: boolean }) {
  const { org, name, plan, sample, orgs, guest } = props;
  const path = usePathname();
  const router = useRouter();
  const nav = useRef<HTMLElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const items = [
    { href: `/app/${org}`, label: "Summary", on: path === `/app/${org}` },
    { href: `/app/${org}/map`, label: "Stack map" },
    { href: `/app/${org}/ask`, label: "Ask" },
    { href: `/app/${org}/statements/pl`, label: "Financial statements", on: path.startsWith(`/app/${org}/statements`) || path.startsWith(`/app/${org}/lines`) },
    { href: `/app/${org}/apps`, label: "App directory" },
    { href: `/app/${org}/after`, label: "After install" },
    { href: `/app/${org}/reviews`, label: "Reviews" },
    { href: `/app/${org}/settings`, label: "Settings" },
  ].map((i) => ({ ...i, on: i.on ?? path.startsWith(i.href) }));

  useLayoutEffect(() => {
    const place = () => {
      const a = nav.current?.querySelector<HTMLElement>("[aria-current=page]");
      if (!ind.current) return;
      ind.current.style.opacity = a ? "1" : "0";
      if (a) {
        ind.current.style.width = `${a.offsetWidth}px`;
        ind.current.style.transform = `translateX(${a.offsetLeft}px)`;
      }
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("click", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("click", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const pick = async (id: string) => {
    setOpen(false);
    await fetch("/api/me/active-org", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ orgId: id }) }).catch(() => null);
    router.push(`/app/${id}`);
  };

  return (
    <header className="top">
      <div className="in">
        <Link className="brand" href={`/app/${org}`} aria-label="FlowStack home">
          <svg width="26" height="22" viewBox="0 0 26 22" aria-hidden="true">
            <rect x="0" y="0" width="14" height="5" fill="currentColor" />
            <rect x="5" y="8.5" width="14" height="5" fill="currentColor" />
            <rect x="10" y="17" width="14" height="5" fill="currentColor" />
          </svg>
          FlowStack
        </Link>
        <nav className="nav" aria-label="Main" ref={nav}>
          {items.map((i) => (
            <Link key={i.href} href={i.href} aria-current={i.on ? "page" : undefined}>
              {i.label}
            </Link>
          ))}
          <span className="ind" ref={ind} aria-hidden="true" />
        </nav>
        <span className="sp" />
        <div className="org" ref={box}>
          <button className="orgb" type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            <i aria-hidden="true" />
            <span>
              {name}
              {plan === "trial" ? <span className="tri">Trial</span> : null}
            </span>
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          <div className="menu" role="menu" hidden={!open}>
            <div className="hd">Organisations on this login</div>
            {(orgs.length ? orgs : [{ id: org, name, sample }]).map((o) => (
              <button key={o.id} type="button" className="mi" role="menuitemradio" aria-checked={o.id === org} aria-current={o.id === org} onClick={() => pick(o.id)}>
                <span>
                  {o.name}
                  {o.sample ? <small>sample</small> : null}
                </span>
              </button>
            ))}
            <hr />
            <div className="hd">Plan</div>
            <div className="mi" role="none">
              <span>{PLAN_LABEL[plan] ?? plan}</span>
            </div>
            <hr />
            <Link className="mi" role="menuitem" href={`/app/${org}/settings`} onClick={() => setOpen(false)}>
              Settings and Xero connection
            </Link>
            {guest ? (
              <a className="mi" role="menuitem" href="/connect">
                Connect your Xero
              </a>
            ) : (
              <>
                <a className="mi" role="menuitem" href="/connect">
                  + Connect another Xero organisation
                </a>
                <form method="post" action="/api/auth/logout">
                  <button type="submit" className="mi" role="menuitem">
                    Sign out
                  </button>
                </form>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
