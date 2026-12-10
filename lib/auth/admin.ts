/**
 * Who is an admin (owner decision 10 Dec 2026, SECURITY-BUILD §1.3): BOTH users.is_admin AND the user's email in
 * ADMIN_EMAILS (read live). Sign-in never sets is_admin; an admin grants it with an audit row (setAdmin).
 * The email only counts because it belongs to a user who signed in with a verified Xero identity.
 */
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { audit } from "@/lib/audit";
import { adminDb } from "@/lib/db/client";
import { adminEmails } from "@/lib/env";

export function adminByRow(row: { isAdmin: boolean; email: string } | undefined | null): boolean {
  return Boolean(row?.isAdmin && adminEmails().includes(row.email.toLowerCase()));
}

export async function isAdminUser(userId: string | undefined | null): Promise<boolean> {
  if (!userId) return false;
  const [row] = await (await adminDb()).select({ isAdmin: users.isAdmin, email: users.email }).from(users).where(eq(users.id, userId));
  return adminByRow(row);
}

/** Grant or remove users.is_admin. Granting needs the target's email to be in ADMIN_EMAILS too, or it does nothing. */
export async function setAdmin(byUserId: string, targetUserId: string, isAdmin: boolean, req?: Request) {
  const db = await adminDb();
  const [row] = await db.select({ id: users.id, email: users.email, isAdmin: users.isAdmin }).from(users).where(eq(users.id, targetUserId));
  if (!row) return { changed: false, reason: "no_such_user" as const };
  if (isAdmin && !adminEmails().includes(row.email.toLowerCase())) {
    await audit({ actor: `admin:${byUserId}`, action: "admin.grant", outcome: "failure", reason: "email_not_in_admin_emails", source: "setAdmin", req, detail: { user_id: targetUserId } });
    return { changed: false, reason: "email_not_in_admin_emails" as const };
  }
  if (row.isAdmin === isAdmin) return { changed: false, reason: "unchanged" as const };
  await db.update(users).set({ isAdmin }).where(eq(users.id, targetUserId));
  await audit({ actor: `admin:${byUserId}`, action: isAdmin ? "admin.grant" : "admin.revoke", outcome: "success", source: "setAdmin", req, detail: { user_id: targetUserId } });
  return { changed: true, reason: null };
}
