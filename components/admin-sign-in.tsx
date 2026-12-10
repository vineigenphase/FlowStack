import { getSessionInfo } from "@/lib/auth/session";
import { isAdminUser } from "@/lib/auth/admin";
import { adminFresh } from "@/lib/auth/sessions";
import { signInHref } from "@/lib/ui/signin";

/**
 * Shown on /admin pages to anyone who isn't an admin right now: a "Sign in with Xero" button that comes back to this
 * page; when signed in with a non-admin email, which account it is; and when an admin's session is too old or idle
 * (SECURITY-BUILD §1.3: 12 hours / 30 minutes), a button to sign in again.
 */
export async function AdminSignIn({ next }: { next: string }) {
  const { s, row } = await getSessionInfo();
  const si = signInHref(next);
  const label = si.dev ? "Sign in (local sample data)" : "Sign in with Xero";
  if (!s.userId || !row) {
    return (
      <>
        <p>This page is for the FlowStack team. Sign in with the Xero login that uses your admin email.</p>
        <p>
          <a className="btn" href={si.href}>{label}</a>
        </p>
      </>
    );
  }
  if ((await isAdminUser(s.userId)) && !adminFresh(row)) {
    const again = si.dev ? si.href : `${si.href}${si.href.includes("?") ? "&" : "?"}reauth=1`;
    return (
      <>
        <p>
          Your admin session has timed out (no admin activity for a while, or signed in too long ago). Sign in with Xero
          again to carry on.
        </p>
        <p>
          <a className="btn" href={again}>{label}</a>
        </p>
      </>
    );
  }
  return (
    <>
      <p>
        You&apos;re signed in as <strong>{s.email || "an unknown email"}</strong>, which isn&apos;t an admin account.
      </p>
      <p>
        <a className="btn ghost" href={si.href}>Sign in with a different Xero login</a>
      </p>
    </>
  );
}
