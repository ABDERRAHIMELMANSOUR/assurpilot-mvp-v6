// src/app/api/crm/sites/[id]/route.ts — revoke a website key (administrator): its requests get 401.
import { handleApiError } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { audit } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";
import { revokeSite } from "@/lib/crm/sites";
import { withCrmTables } from "@/lib/crm/tables";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  try {
    const access = await requireCrm({ admin: true });
    const site = await withCrmTables(() => revokeSite(params.id));
    await audit(access.user, "SITE_REVOQUE", site.code);
    return noStore({ site });
  } catch (error) {
    return handleApiError(error, "crm site revoke");
  }
}
