// src/app/api/whatsapp/conversations/route.ts
//
// GET : the conversations the viewer may see (src/lib/whatsapp/scope.ts), most
//       recent first. Filters: ?owner=<userId> (a coach's adviser, or anyone for an
//       admin), ?unassigned=1 (admin, coach: the queue), ?q= (number or name),
//       ?lead=ad (clients from a Meta ad: referral or ad prefilled message) | todo (from an ad, not qualified yet) |
//       INTERESSE | CURIEUX | PAS_INTERESSE,
//       ?reply=waiting (the client wrote last, no answer yet) | seen (the client read our
//       last message and has not answered), see src/lib/whatsapp/replyState.ts.
//       The answer counts both, with every other filter applied, for the filter buttons.
// POST: "Nouvelle conversation" — write first to a client with an approved template.
//       { phone, clientName?, ownerUserId?, templateName, params[] }
//       Owner: a conseiller writes for themselves; a coach for themselves or one of
//       their conseillers; an admin for anyone (or nobody: the queue). The adviser
//       variable ({{2}}) is the owner's name, set by the server. A client already
//       followed by someone the viewer cannot see is refused (409), never taken over.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { ApiError, badRequest, conflict, handleApiError, readJson, requireUser } from "@/lib/api";
import { normalizePhone } from "@/lib/phone";
import { assertCanAssign, canReply, conversationScopeFor } from "@/lib/whatsapp/scope";
import { assertWhatsAppTarget, requireWhatsApp } from "@/lib/whatsapp/access";
import { withWhatsAppTables, WHATSAPP_TABLES_HINT, isMissingTable } from "@/lib/whatsapp/tables";
import { activeNumber, sendingNumberForPole } from "@/lib/whatsapp/config";
import { loadWaAzzurSettings } from "@/lib/whatsapp/azzur";
import { composerState, isFromAd, isLeadStatus, toWaId } from "@/lib/whatsapp/rules";
import { adviserName, adviserPole, assertSendConfigured, conversationPoleOf, lastOutboundAtMany, parseSendRequest, sendInConversation } from "@/lib/whatsapp/send";
import { scheduleWhatsAppAzzur } from "@/lib/whatsapp/azzur";
import { conversationIdsByState, isReplyState, replyStatesOf } from "@/lib/whatsapp/replyState";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_ROWS = 300;

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const p = req.nextUrl.searchParams;

    const clauses: Prisma.WaConversationWhereInput[] = [await conversationScopeFor(user)];
    const owner = p.get("owner");
    if (owner) clauses.push({ ownerUserId: owner });
    if (p.get("unassigned") === "1") clauses.push({ ownerUserId: null });
    const lead = p.get("lead");
    const fromAd: Prisma.WaConversationWhereInput = {
      OR: [{ ctwaClid: { not: null } }, { adSourceId: { not: null } }, { adPrefillAt: { not: null } }],
    };
    if (lead === "ad") clauses.push(fromAd);
    else if (lead === "todo") clauses.push(fromAd, { leadStatus: null });
    else if (isLeadStatus(lead)) clauses.push({ leadStatus: lead });
    const q = (p.get("q") ?? "").trim();
    if (q) {
      const digits = q.replace(/\D/g, "");
      clauses.push({
        OR: [
          { clientName: { contains: q, mode: "insensitive" } },
          ...(digits.length >= 3 ? [{ waId: { contains: digits.replace(/^0/, "") } }, { clientPhone: { contains: digits } }] : []),
        ],
      });
    }

    // "En attente de réponse" / "Vu, sans réponse": counted inside the viewer's scope
    // and the other filters, so the buttons say how many each would show.
    const byState = await withWhatsAppTables(() => conversationIdsByState());
    const [waitingCount, seenCount] = await Promise.all([
      prisma.waConversation.count({ where: { AND: [...clauses, { id: { in: byState.waiting } }] } }),
      prisma.waConversation.count({ where: { AND: [...clauses, { id: { in: byState.seen } }] } }),
    ]);
    const reply = p.get("reply");
    if (isReplyState(reply)) clauses.push({ id: { in: byState[reply] } });

    const [rows, number] = await Promise.all([
      withWhatsAppTables(() =>
        prisma.waConversation.findMany({
          where: { AND: clauses },
          include: { owner: { select: { id: true, nom: true, prenom: true, team: { select: { nom: true } } } } },
          orderBy: { lastMessageAt: "desc" },
          take: MAX_ROWS,
        })
      ),
      activeNumber(),
    ]);
    const [lastOut, settings, total, replyStates] = await Promise.all([
      lastOutboundAtMany(rows.map((c) => c.id)),
      loadWaAzzurSettings(),
      // The list shows the MAX_ROWS most recent: say how many there are in all, so the
      // older ones are known to be there (reachable with the search and the filters).
      rows.length < MAX_ROWS ? Promise.resolve(rows.length) : prisma.waConversation.count({ where: { AND: clauses } }),
      replyStatesOf(rows.map((c) => c.id)),
    ]);
    // Each conversation is written from its pôle's number: its window is that number's.
    const numberIds = new Map<string, string>();
    for (const c of rows) {
      const n = await sendingNumberForPole(conversationPoleOf(c, c.owner?.team?.nom, settings.poles), number);
      numberIds.set(c.id, n.phoneNumberId);
    }

    return NextResponse.json({
      activeSlot: number.slot,
      total,
      replyCounts: { waiting: waitingCount, seen: seenCount },
      conversations: rows.map((c) => {
        const state = composerState(c, lastOut.get(c.id) ?? null, numberIds.get(c.id) ?? number.phoneNumberId).state;
        return {
        id: c.id,
        waId: c.waId,
        clientPhone: c.clientPhone,
        clientName: c.clientName,
        owner: c.owner ? { id: c.owner.id, nom: c.owner.nom, prenom: c.owner.prenom } : null,
        initiatedByMe: c.initiatedById === user.userId,
        lastMessageAt: c.lastMessageAt,
        lastMessagePreview: c.lastMessagePreview,
        unreadCount: c.unreadCount,
        windowOpen: state === "open",
        composerState: state,
        fromAd: isFromAd(c),
        leadStatus: c.leadStatus,
        // Phone appointment the client asked through the automatic welcome, as they wrote it.
        callbackSlot: c.callbackSlot,
        welcomeState: c.welcomeState,
        replyState: replyStates.get(c.id) ?? null,
        };
      }),
    });
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: WHATSAPP_TABLES_HINT }, { status: 503 });
    return handleApiError(error, "GET /api/whatsapp/conversations");
  }
}

type NewConversationBody = {
  phone?: unknown;
  clientName?: unknown;
  ownerUserId?: unknown;
  templateName?: unknown;
  params?: unknown;
};

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    await requireWhatsApp(user);
    const body = await readJson<NewConversationBody>(req);

    const waId = toWaId(typeof body.phone === "string" ? body.phone : "");
    if (!waId) throw badRequest("Numéro invalide : saisissez un mobile (06…, 07…) ou un numéro international (+…)");
    const clientName = typeof body.clientName === "string" ? body.clientName.replace(/\s+/g, " ").trim().slice(0, 120) : "";

    // Who the conversation will belong to.
    let ownerUserId: string | null;
    if (user.role === "CONSEILLER") {
      ownerUserId = user.userId;
    } else {
      const requested = body.ownerUserId === undefined || body.ownerUserId === "" ? undefined : body.ownerUserId;
      if (requested !== undefined && requested !== null && typeof requested !== "string") throw badRequest("ownerUserId invalide");
      ownerUserId = requested === undefined ? (user.role === "SUPERVISEUR" ? user.userId : null) : (requested as string | null);
      await assertCanAssign(user, { ownerUserId: null }, ownerUserId);
    }

    await assertSendConfigured(await adviserPole(ownerUserId ?? user.userId));

    const existing = await withWhatsAppTables(() =>
      prisma.waConversation.findUnique({ where: { waId }, include: { owner: { select: { role: true, superviseurId: true } } } })
    );
    let visible = false;
    if (existing) {
      visible = !!(await prisma.waConversation.findFirst({
        where: { AND: [{ id: existing.id }, await conversationScopeFor(user)] },
        select: { id: true },
      }));
      if (!visible && existing.ownerUserId !== null) {
        throw conflict("Ce client a déjà une conversation WhatsApp suivie par un autre conseiller.");
      }
      if (visible && existing.ownerUserId !== null && !canReply(user, existing)) {
        return NextResponse.json(
          { error: "Ce client a déjà une conversation WhatsApp, suivie par un conseiller de votre équipe.", conversationId: existing.id },
          { status: 409 }
        );
      }
      // A waiting client of the other company's number is not taken over from here.
      if (existing.ownerUserId === null && ownerUserId) {
        const target = await prisma.user.findUnique({ where: { id: ownerUserId }, select: { team: { select: { nom: true } } } });
        await assertWhatsAppTarget(existing, target?.team?.nom);
      }
      // An existing conversation keeps its owner; an unassigned one goes to the chosen owner.
      if (existing.ownerUserId !== null) ownerUserId = existing.ownerUserId;
    }

    // Everything is checked before anything is written.
    const request = await parseSendRequest(
      { type: "template", templateName: body.templateName, params: body.params },
      await adviserName(ownerUserId ?? user.userId),
      await adviserPole(ownerUserId ?? user.userId)
    );

    const now = new Date();
    let conv;
    if (!existing) {
      try {
        conv = await prisma.waConversation.create({
          data: {
            waId,
            clientPhone: normalizePhone(waId),
            clientName,
            ownerUserId,
            assignedAt: ownerUserId ? now : null,
            assignedById: ownerUserId ? user.userId : null,
            initiatedById: user.userId,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw conflict("Ce client vient d'écrire : rechargez la liste et ouvrez sa conversation.");
        }
        throw error;
      }
    } else if (existing.ownerUserId === null) {
      conv = await prisma.waConversation.update({
        where: { id: existing.id },
        data: {
          ownerUserId,
          assignedAt: ownerUserId ? now : null,
          assignedById: ownerUserId ? user.userId : null,
          initiatedById: existing.initiatedById ?? user.userId,
          ...(clientName && !existing.clientName ? { clientName } : {}),
        },
      });
    } else {
      conv = clientName && !existing.clientName
        ? await prisma.waConversation.update({ where: { id: existing.id }, data: { clientName } })
        : existing;
    }

    try {
      const message = await sendInConversation(conv, request, user.userId);
      // A client who had already written (e.g. from a Meta ad) and just got an adviser:
      // their AZZUR fiche can be created now.
      if (existing && conv.ownerUserId) scheduleWhatsAppAzzur([conv.id]);
      return NextResponse.json({ conversationId: conv.id, message }, { status: 201 });
    } catch (error) {
      // The conversation exists and shows the failed message: say so, and where.
      if (error instanceof ApiError) {
        return NextResponse.json({ error: error.message, conversationId: conv.id }, { status: error.status });
      }
      throw error;
    }
  } catch (error) {
    if (isMissingTable(error)) return NextResponse.json({ error: WHATSAPP_TABLES_HINT }, { status: 503 });
    return handleApiError(error, "POST /api/whatsapp/conversations");
  }
}
