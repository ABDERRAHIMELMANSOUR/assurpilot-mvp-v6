// src/app/api/whatsapp/conversations/[id]/lead/route.ts
//
// PUT { status: "INTERESSE" | "CURIEUX" | "PAS_INTERESSE" | null }
// Qualifies the client (a lead from a Meta ad, or any client). The adviser of the
// conversation, their coach (any conversation they see) or an administrator.
// A qualification that maps to a Meta event (src/lib/whatsapp/capi.ts) is reported
// to Meta's Conversions API; the answer says what happened.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { badRequest, forbidden, handleApiError, readJson, requireUser } from "@/lib/api";
import { loadVisibleConversation } from "@/lib/whatsapp/scope";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { isLeadStatus } from "@/lib/whatsapp/rules";
import { reportLeadToMeta, type CapiOutcome } from "@/lib/whatsapp/capi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const body = await readJson<{ status?: unknown }>(req);
    const status = body.status === null ? null : isLeadStatus(body.status) ? body.status : undefined;
    if (status === undefined) throw badRequest("status doit valoir INTERESSE, CURIEUX, PAS_INTERESSE ou null");

    const conv = await withWhatsAppTables(() => loadVisibleConversation(user, params.id));
    if (user.role === "CONSEILLER" && conv.ownerUserId !== user.userId) {
      throw forbidden("Seul le conseiller de ce client, son responsable ou un administrateur peut le qualifier");
    }

    await prisma.waConversation.update({
      where: { id: conv.id },
      data: { leadStatus: status, leadQualifiedAt: status ? new Date() : null, leadQualifiedById: status ? user.userId : null },
    });
    let meta: CapiOutcome | null = null;
    if (status && status !== conv.leadStatus) meta = await reportLeadToMeta(conv, status, user.userId);
    return NextResponse.json({ leadStatus: status, meta });
  } catch (error) {
    return handleApiError(error, "PUT /api/whatsapp/conversations/[id]/lead");
  }
}
