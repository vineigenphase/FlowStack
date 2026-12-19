import { NextResponse } from "next/server";
import { handle } from "@/lib/api";
import { env } from "@/lib/env";
import { audit } from "@/lib/audit";
import { endSession, getSession } from "@/lib/auth/session";
import { revokeAllForUser } from "@/lib/auth/sessions";
import { assertSameOrigin } from "@/lib/http/origin";

export const dynamic = "force-dynamic";

/**
 * Sign out (SECURITY-BUILD §1.3): POST from our own origin only; revokes the session record, clears the cookie and
 * 302s to /. `?everywhere=1` also revokes every other session of this user ("Sign out everywhere" in Settings).
 */
export const POST = handle(async (req: Request) => {
  await assertSameOrigin(req);
  const s = await getSession();
  const userId = s.userId;
  const everywhere = new URL(req.url).searchParams.get("everywhere") === "1";
  let others = 0;
  if (userId && everywhere) others = await revokeAllForUser(userId, "sign_out_everywhere");
  await endSession(everywhere ? "sign_out_everywhere" : "sign_out");
  if (userId) {
    await audit({ actor: userId, action: everywhere ? "auth.sign_out_everywhere" : "auth.sign_out", outcome: "success", source: "logout", req, detail: everywhere ? { revoked: others } : undefined });
  }
  return NextResponse.redirect(new URL("/", env().APP_URL), 302);
});
