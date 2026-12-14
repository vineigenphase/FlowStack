import { NextResponse } from "next/server";
import { handle } from "@/lib/api";
import { env } from "@/lib/env";
import { endSession, requireUser } from "@/lib/auth/session";
import { assertSameOrigin } from "@/lib/http/origin";
import { CONFIRM_WORD, deleteAccount } from "@/lib/privacy";

export const dynamic = "force-dynamic";

/**
 * Settings → "Delete my account and data" (SECURITY-BUILD §6). A plain form POST from our own origin, with the
 * confirmation word typed. Deletes at once (lib/privacy deleteAccount), clears the cookie and 303s to the home page.
 * A wrong or missing word sends the person back to Settings with nothing changed.
 */
export const POST = handle(async (req: Request) => {
  await assertSameOrigin(req);
  const u = await requireUser();
  const form = await req.formData().catch(() => null);
  const confirm = String(form?.get("confirm") ?? "").trim();
  const org = String(form?.get("org") ?? "");
  const back = /^[0-9a-f-]{36}$/i.test(org) ? `/app/${org}/settings` : "/";
  if (confirm !== CONFIRM_WORD) return NextResponse.redirect(new URL(`${back}?delete=confirm#delete`, env().APP_URL), 303);
  await deleteAccount(u.userId, { req });
  await endSession("account_deleted");
  return NextResponse.redirect(new URL("/?account=deleted", env().APP_URL), 303);
});
