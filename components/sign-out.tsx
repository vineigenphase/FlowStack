/**
 * Sign out is a plain form POST (SECURITY-BUILD §1.3): the browser sends Origin, the server revokes the session and
 * answers 302 to /. `everywhere` signs out every browser.
 */
export function SignOut({ everywhere = false, label }: { everywhere?: boolean; label?: string }) {
  return (
    <form method="post" action={everywhere ? "/api/auth/logout?everywhere=1" : "/api/auth/logout"} className="signout-form">
      <button type="submit" className="link-btn">
        {label ?? (everywhere ? "Sign out everywhere" : "Sign out")}
      </button>
    </form>
  );
}
