import Link from "next/link";
import { CONFIRM_WORD } from "@/lib/privacy";

/**
 * Settings → Your data (SECURITY-BUILD §6): download this business's data, or delete your account and the data only
 * you hold. The delete is a plain form POST with a typed word, checked on the server (app/api/me/delete).
 */
export function YourData({ org, canExport, mismatch }: { org: string; canExport: boolean; mismatch: boolean }) {
  return (
    <>
      <h2 id="your-data">Your data</h2>
      {canExport ? (
        <p>
          <a href={`/api/orgs/${org}/export`} download>
            Download this business&apos;s data
          </a>{" "}
          <span className="meta">(a JSON file: settings, flags, your answers and feedback, apps, reviews and quote requests; not your Xero ledger, which stays in Xero)</span>
        </p>
      ) : null}
      <p className="meta">
        What we hold and why: <Link href="/privacy">privacy notice</Link>.
      </p>

      <h3 id="delete">Delete my account and data</h3>
      <p>
        This deletes your FlowStack account straight away. For each business where you&apos;re the only member, we also
        disconnect Xero, cancel any subscription and delete everything we hold for it. Businesses you share with other
        people stay for them; we remove your name from what you wrote there. You can&apos;t undo this.
      </p>
      <form method="post" action="/api/me/delete" className="filters">
        <input type="hidden" name="org" value={org} />
        <label>
          Type {CONFIRM_WORD} to confirm{" "}
          <input name="confirm" autoComplete="off" required pattern={CONFIRM_WORD} aria-describedby={mismatch ? "delete-error" : undefined} />
        </label>
        <button type="submit" className="btn danger">
          Delete my account and data
        </button>
      </form>
      {mismatch ? (
        <p id="delete-error" role="alert" className="meta">
          Nothing was deleted: type {CONFIRM_WORD} exactly to confirm.
        </p>
      ) : null}
    </>
  );
}
