// src/app/api/crm/leads/[id]/route.ts
//
// GET    one lead's fiche (within the user's sociétés).
// DELETE administrator only: deletion on the prospect's request, { messages: boolean } also
//        deletes their WhatsApp messages in AssurPilot (src/lib/crm/gdpr.ts).
import type { NextRequest } from "next/server";
import { handleApiError, notFound, readJson } from "@/lib/api";
import { requireCrm } from "@/lib/crm/access";
import { leadFiche } from "@/lib/crm/data";
import { deleteOnRequest } from "@/lib/crm/gdpr";
import { noStore } from "@/lib/crm/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireCrm();
    const fiche = await leadFiche(params.id, access.societes, access.user);
    if (!fiche) throw notFound("Lead introuvable");
    return noStore(fiche);
  } catch (error) {
    return handleApiError(error, "crm lead");
  }
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const access = await requireCrm({ admin: true });
    const body = await readJson<{ messages?: boolean }>(req).catch(() => ({} as { messages?: boolean }));
    const done = await deleteOnRequest(params.id, access.user, body.messages === true);
    if (!done) throw notFound("Lead introuvable");
    return noStore({ ok: true, ...done });
  } catch (error) {
    return handleApiError(error, "crm lead delete");
  }
}
