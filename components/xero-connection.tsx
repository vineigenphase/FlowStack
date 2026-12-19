import { connectionState, type ConnectionState } from "@/lib/xero/connection-state";
import { signInHref } from "@/lib/ui/signin";
import { PostButton } from "@/components/post-button";

const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }) : "");

/**
 * Every org page, under the header (SECURITY-BUILD §7.4): when Xero stopped our access (disconnected in Xero, or 60
 * days unused), say so and offer to reconnect. Nothing for a connected, never-connected or demo business.
 */
export async function XeroBanner({ org, guest }: { org: string; guest: boolean }) {
  if (guest) return null;
  const s = await connectionState(org);
  if (s.state !== "lost" && s.state !== "disconnected") return null;
  const si = signInHref(`/app/${org}`);
  return (
    <div className="banner" role="alert">
      <div className="wrap">
        {s.state === "lost" ? (
          <>
            <strong>Xero is no longer connected.</strong> It was disconnected in Xero, or not used for 60 days. Your figures are from the
            last refresh. <a href={si.href}>Reconnect Xero</a> within 30 days to keep your answers and settings.
          </>
        ) : (
          <>
            <strong>You disconnected Xero.</strong> We delete this business&apos;s data within 24 hours. <a href={si.href}>Reconnect Xero</a> to
            keep it.
          </>
        )}
      </div>
    </div>
  );
}

/** Settings → Xero connection: which organisation, its state, and Disconnect (owners only). */
export async function XeroConnection({ org, orgName, canDisconnect }: { org: string; orgName: string; canDisconnect: boolean }) {
  const s: ConnectionState = await connectionState(org);
  if (s.state === "none") return null;
  const si = signInHref(`/app/${org}/settings`);
  return (
    <>
      <h2 id="xero">Xero connection</h2>
      {s.state === "active" ? (
        <>
          <p>
            Connected to <b>{orgName}</b> in Xero, read-only. We never change anything in your books.
          </p>
          {canDisconnect ? (
            <details className="disconnect">
              <summary>Disconnect Xero</summary>
              <p>
                We stop reading <b>{orgName}</b>, tell Xero to remove our access, and delete everything we hold for this business within 24
                hours. Anyone else who uses this business in FlowStack loses it too.
              </p>
              <PostButton url={`/api/orgs/${org}/disconnect`} label={`Disconnect ${orgName}`} className="btn danger" />
            </details>
          ) : (
            <p className="meta">Only the person who connected this business can disconnect it.</p>
          )}
        </>
      ) : s.state === "lost" ? (
        <p>
          Xero stopped our access to <b>{orgName}</b>{s.since ? ` on ${day(s.since)}` : ""}. <a href={si.href}>Reconnect Xero</a>
        </p>
      ) : (
        <p>
          Disconnected{s.since ? ` on ${day(s.since)}` : ""}. Data is deleted within 24 hours. <a href={si.href}>Reconnect Xero</a>
        </p>
      )}
    </>
  );
}
