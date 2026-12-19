import { z } from "zod";
import { body, handle, HttpError, type Params } from "@/lib/api";
import { requireAdmin } from "@/lib/auth/session";
import { setAdmin } from "@/lib/auth/admin";

export const dynamic = "force-dynamic";

/** An admin grants or removes users.is_admin (audit-logged). Granting also needs the email in ADMIN_EMAILS. */
export const POST = handle(async (req: Request, { params }: Params<{ id: string }>) => {
  const me = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, "Not found");
  const b = await body(req, z.object({ isAdmin: z.boolean() }).strict());
  if (id === me.userId && !b.isAdmin) throw new HttpError(409, "You can't remove your own admin rights");
  const r = await setAdmin(me.userId, id, b.isAdmin, req);
  if (r.reason === "no_such_user") throw new HttpError(404, "Not found");
  if (r.reason === "email_not_in_admin_emails") throw new HttpError(422, "Add this person's email to ADMIN_EMAILS in Vercel first");
  return r;
});
