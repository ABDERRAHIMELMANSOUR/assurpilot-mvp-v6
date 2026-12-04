// src/app/api/whatsapp/conversations/[id]/azzur/route.ts
//
// POST: ADMINISTRATOR ONLY. Creates the AZZUR fiche of a conversation that has none
// yet, or retries it after a failure or an interrupted send (src/lib/whatsapp/azzur.ts). The same rules apply: client who wrote,
// adviser of a Santé ALM team, switch and link set.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { conflict, handleApiError, requireRole } from "@/lib/api";
import { loadVisibleConversation } from "@/lib/whatsapp/scope";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { isStalePending, retryConversationAzzur } from "@/lib/whatsapp/azzur";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireRole("ADMINISTRATEUR");
    const conv = await withWhatsAppTables(() => loadVisibleConversation(admin, params.id));
    if (conv.azzurOutcome === "sent" || conv.azzurOutcome === "duplicate" || (conv.azzurOutcome === "pending" && !isStalePending(conv))) {
      throw conflict("La fiche AZZUR de ce client est déjà créée ou en cours.");
    }
    await retryConversationAzzur(conv.id);
    const after = await prisma.waConversation.findUnique({
      where: { id: conv.id },
      select: { azzurOutcome: true, azzurFicheId: true, azzurSentAt: true, azzurDetail: true },
    });
    return NextResponse.json({
      azzur: after?.azzurOutcome
        ? { outcome: after.azzurOutcome, ficheId: after.azzurFicheId, at: after.azzurSentAt, detail: after.azzurDetail }
        : null,
    });
  } catch (error) {
    return handleApiError(error, "POST /api/whatsapp/conversations/[id]/azzur");
  }
}
