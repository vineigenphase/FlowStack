import { getSession } from "@/lib/auth/session";
import { listSessions } from "@/lib/auth/sessions";
import { SignOut } from "@/components/sign-out";
import { env } from "@/lib/env";

const BROWSER: Record<string, string> = { chrome: "Chrome", edge: "Edge", firefox: "Firefox", safari: "Safari", opera: "Opera", bot: "Script or bot", other: "Other browser", unknown: "Unknown browser" };
const hours = (h: number) => (h >= 48 && h % 24 === 0 ? `${h / 24} days` : h === 1 ? "1 hour" : `${h} hours`);
const when =(d: Date) => d.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

/** Settings → Signed in (SECURITY-BUILD §1.3): where you're signed in, and "Sign out everywhere". */
export async function ActiveSessions() {
  const s = await getSession();
  if (!s.userId) return null;
  const list = await listSessions(s.userId);
  return (
    <>
      <h2>Where you&apos;re signed in</h2>
      <table className="tbl small">
        <thead>
          <tr>
            <th>Browser</th>
            <th>Signed in</th>
            <th>Last active</th>
          </tr>
        </thead>
        <tbody>
          {list.map((x) => (
            <tr key={x.id}>
              <td>
                {BROWSER[x.ua] ?? x.ua}
                {x.id === s.sid ? " (this one)" : ""}
              </td>
              <td>{when(x.createdAt)}</td>
              <td>{when(x.lastSeenAt)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="meta">
        You&apos;re signed out after {hours(env().SESSION_IDLE_MIN / 60)} without activity, and after {hours(env().SESSION_ABS_HOURS)} in any case.{" "}
        <SignOut everywhere />
      </p>
    </>
  );
}
