import { NextResponse } from "next/server";
import { handle, type Params } from "@/lib/api";
import { env } from "@/lib/env";
import { getSession } from "@/lib/auth/session";
import { joinFirm } from "@/lib/firms";
import { signInHref } from "@/lib/ui/signin";

export const dynamic = "force-dynamic";

const TOKEN = /^[A-Za-z0-9_-]{8,128}$/;

/**
 * Open a practice invite link. GET changes nothing (SECURITY-BUILD §2.2): sign in first if needed (Xero, never an email
 * link), then the confirmation page, whose button POSTs back here (Origin-checked by proxy.ts) to join.
 */
export const GET = handle(async (req: Request, { params }: Params<{ token: string }>) => {
  const { token } = await params;
  if (!TOKEN.test(token)) return NextResponse.redirect(new URL("/practice", env().APP_URL), 303);
  const s = await getSession();
  if (!s.userId) return NextResponse.redirect(new URL(signInHref(new URL(req.url).pathname).href, env().APP_URL), 303);
  return NextResponse.redirect(new URL(`/practice/join/${token}`, env().APP_URL), 303);
});

export const POST = handle(async (_req: Request, { params }: Params<{ token: string }>) => {
  const { token } = await params;
  const s = await getSession();
  if (!s.userId || !TOKEN.test(token)) return NextResponse.redirect(new URL("/connect", env().APP_URL), 303);
  const firmId = await joinFirm(token, s.userId);
  return NextResponse.redirect(new URL(`/practice/${firmId}`, env().APP_URL), 303);
});
