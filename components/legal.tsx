import Link from "next/link";

/** Until the owner's lawyer supplies the final text (SECURITY-BUILD §6), every legal page says so at the top. */
export function DraftNotice() {
  return (
    <p className="banner" role="note">
      <strong>DRAFT, NOT LEGAL ADVICE.</strong> This page is a working draft written before legal review. The final text
      will replace it before launch. Items in [square brackets] are still to be filled in.
    </p>
  );
}

/** Privacy and terms links: the footer of the app, the landing page and /connect. */
export function LegalLinks() {
  return (
    <nav aria-label="Legal" className="legal-links small muted">
      <Link href="/privacy">Privacy</Link> · <Link href="/privacy#processors">Sub-processors</Link> · <Link href="/terms">Terms</Link>
    </nav>
  );
}
