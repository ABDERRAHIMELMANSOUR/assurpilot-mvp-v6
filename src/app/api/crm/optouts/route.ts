// src/app/api/crm/optouts/route.ts — take a number off the STOP list (administrator), only when the
// client asked again in writing to receive messages. Body: { telephone }.
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, handleApiError, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { audit } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";
import { maskPhone, nationalPhone, waIdOf } from "@/lib/crm/rules";
import { withCrmTables } from "@/lib/crm/tables";
import { removeOptout } from "@/lib/whatsapp/optout";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(req: NextRequest) {
  try {
    const access = await requireCrm({ admin: true });
    const b = await readJson<{ telephone?: string }>(req);
    const phone = nationalPhone(b.telephone);
    if (!phone) throw badRequest("Numéro de mobile invalide");
    const waId = waIdOf(phone);
    if (!waId) throw badRequest("Numéro de mobile invalide");
    const removed = await removeOptout(waId);
    if (removed) {
      await withCrmTables(() => prisma.webLead.updateMany({ where: { waId, waStatus: "STOP" }, data: { waStatus: "IGNORE", waStatusAt: new Date() } }));
      await audit(access.user, "STOP_RETIRE", maskPhone(phone));
    }
    return noStore({ removed });
  } catch (error) {
    return handleApiError(error, "crm optout remove");
  }
}
