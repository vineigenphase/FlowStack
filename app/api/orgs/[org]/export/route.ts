import { handle, HttpError, type Params } from "@/lib/api";
import { requireOrgMember } from "@/lib/auth/session";
import { audit } from "@/lib/audit";
import { exportOrgData } from "@/lib/privacy";

export const dynamic = "force-dynamic";

/**
 * Settings → "Download my data" (SECURITY-BUILD §6): this business's FlowStack data as a JSON download. Members of
 * the business only: not a practice looking after it, and not an admin (an admin reads the database another way,
 * and that's audited there). Audit-logged.
 */
export const GET = handle(async (req: Request, { params }: Params<{ org: string }>) => {
  const { org } = await params;
  const m = await requireOrgMember(org);
  if (m.via !== "org") throw new HttpError(403, "Only a member of this business can download its data");
  const data = await exportOrgData(org);
  if (!data) throw new HttpError(404, "Org not found");
  await audit({ actor: m.userId, action: "privacy.data_exported", outcome: "success", orgId: org, source: "settings", req });
  const day = data.exportedAt.slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="flowstack-export-${day}.json"`,
      "cache-control": "no-store",
    },
  });
});
