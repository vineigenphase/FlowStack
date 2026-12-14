import { HttpError } from "@/lib/api";
import { requireUser } from "@/lib/auth/session";
import { SiteHeader } from "@/components/site-header";
import { signInHref } from "@/lib/ui/signin";
import { XeroButton } from "@/components/xero-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Join a practice · FlowStack" };

/** Confirm before joining (SECURITY-BUILD §2.2: opening a link never changes anything; the button POSTs). */
export default async function JoinPractice({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const safe = /^[A-Za-z0-9_-]{8,128}$/.test(token) ? token : null;
  let email = "";
  try {
    email = (await requireUser()).email;
  } catch (e) {
    if (!(e instanceof HttpError)) throw e;
  }
  const si = signInHref(`/api/join/${safe ?? ""}`);
  return (
    <>
      <SiteHeader />
      <main className="wrap">
        <h1>Join a practice</h1>
        {!safe ? (
          <p>This invite link isn&apos;t valid. Ask for a new one.</p>
        ) : !email ? (
          <p>
            <XeroButton kind="signin" href={si.href} dev={si.dev} />
          </p>
        ) : (
          <>
            <p>
              You&apos;ve been invited to join a practice on FlowStack. You&apos;re signed in as <strong>{email}</strong>.
            </p>
            <form method="post" action={`/api/join/${safe}`}>
              <button type="submit" className="btn">Join the practice</button>
            </form>
          </>
        )}
      </main>
    </>
  );
}
