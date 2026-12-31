// src/lib/whatsapp/send.ts
//
// Sending a message from the app: enforce the 24-hour rule, record the message
// as "pending", hand it to Meta from the conversation's number (its pôle's dedicated
// number, else the active main / backup number), then keep Meta's id so the status
// webhooks (sent / delivered / read / failed) find it.
import { prisma } from "@/lib/prisma";
import { ApiError, badRequest } from "@/lib/api";
import { accessToken, sendingNumberForPole, type WaNumber } from "@/lib/whatsapp/config";
import { sendMessage, uploadMedia, type OutgoingMessage } from "@/lib/whatsapp/graph";
import { FREE_TEXT_MAX, composerState, isTemplateName, preview, renderTemplate, templateAllowedFor } from "@/lib/whatsapp/rules";
import { outboundBody, type OutboundFile } from "@/lib/whatsapp/outboundMedia";
import { routeKeyFor, type RouteKey } from "@/lib/azzurRouting";
import { loadWaAzzurSettings, poleOfNumber } from "@/lib/whatsapp/azzur";
import { findTemplate } from "@/lib/whatsapp/templates";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { isOptedOut } from "@/lib/whatsapp/optout";
import { stopWelcomeForManual } from "@/lib/whatsapp/welcomeStop";

export type SendRequest =
  | { type: "text"; body: string }
  | {
      type: "template";
      templateName: string;
      params: string[];
      language: string;
      /** The WhatsApp Business Account the template exists in. */
      wabaId: string;
      /** The final text, when Meta gave us the template body. */
      rendered: string | null;
      /** The adviser's own words inside a "Message libre" template. */
      free: boolean;
    }
  | { type: "media"; file: OutboundFile; caption: string };

const MAX_TEXT = 4096; // Meta's limit for a text body

/** "Prénom Nom" of a user, for the adviser variable of the templates. */
export async function adviserName(userId: string | null): Promise<string> {
  if (!userId) return "";
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { prenom: true, nom: true } });
  return u ? `${u.prenom} ${u.nom}`.replace(/\s+/g, " ").trim() : "";
}

/** The pôle (SANTE_ALM, AUTO_ALM...) of a user's team, or null when it names none. */
export async function adviserPole(userId: string | null): Promise<RouteKey | null> {
  if (!userId) return null;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { team: { select: { nom: true } } } });
  return routeKeyFor(u?.team?.nom ?? null, null);
}

/**
 * Validates a send request. For a template, the adviser variable ({{2}} in the
 * ALM templates) is ALWAYS set here to `adviser` ("Prénom Nom" of the client's
 * conseiller), whatever the browser sent, so a client never receives another
 * adviser's name or a made-up one. `pole` is the pôle of that conseiller: only
 * the templates of that pôle are accepted. `allowFree`: the sender may use "Message libre"
 * in this conversation (rules.ts mayWriteFree); refused everywhere else.
 */
export async function parseSendRequest(raw: Record<string, unknown>, adviser: string, pole: string | null = null, allowFree = false): Promise<SendRequest> {
  if (raw.type === "text") {
    const body = typeof raw.body === "string" ? raw.body.trim() : "";
    if (!body) throw badRequest("Message vide");
    if (body.length > MAX_TEXT) throw badRequest(`Message trop long (${MAX_TEXT} caractères au plus)`);
    return { type: "text", body };
  }
  if (raw.type === "template") {
    const templateName = typeof raw.templateName === "string" ? raw.templateName : "";
    if (!isTemplateName(templateName)) throw badRequest("Modèle inconnu");
    const template = await findTemplate(templateName);
    if (!template) throw badRequest("Modèle inconnu");
    // A Santé adviser sends Santé templates, an Auto adviser Auto templates.
    if (template.freeParam && !allowFree) {
      throw new ApiError(403, "Message libre réservé aux administrateurs, quand le client a déjà écrit");
    }
    // "Message libre" follows the number that writes to the client instead (checked in sendInConversation).
    if (!template.freeParam && !templateAllowedFor(template, pole)) throw badRequest(`Le modèle ${templateName} n'est pas un modèle de ce pôle`);
    if (template.status === "ABSENT") {
      throw badRequest(`Le modèle ${templateName} n'existe pas encore chez Meta sur le compte WhatsApp de ce pôle`);
    }
    if (!template.sendable) {
      throw badRequest(`Le modèle ${templateName} n'est pas approuvé par Meta (statut ${template.status ?? "inconnu"})`);
    }

    const params = Array.isArray(raw.params) ? raw.params.map((p) => String(p ?? "").replace(/\s+/g, " ").trim()) : [];
    if (template.adviserParam) {
      if (!adviser) throw badRequest("Nom du conseiller introuvable pour la variable {{" + template.adviserParam + "}}");
      while (params.length < template.adviserParam) params.push("");
      params[template.adviserParam - 1] = adviser;
    }
    if (template.params !== null && params.length !== template.params) {
      throw badRequest(`Le modèle ${templateName} attend ${template.params} variable(s)`);
    }
    if (params.some((p) => !p)) throw badRequest("Toutes les variables du modèle doivent être remplies");
    if (template.freeParam && params[template.freeParam - 1].length > FREE_TEXT_MAX) {
      throw badRequest(`Message trop long (${FREE_TEXT_MAX} caractères au plus tant que le client n'a pas répondu)`);
    }
    if (params.some((p) => p.length > 1024)) throw badRequest("Variable trop longue");

    return {
      type: "template",
      templateName,
      params,
      language: template.language,
      wabaId: template.wabaId,
      rendered: template.body !== null ? renderTemplate(template.body, params) : null,
      free: template.freeParam !== null,
    };
  }
  throw badRequest("type doit valoir \"text\" ou \"template\"");
}

/**
 * The pôle a conversation is written from: the pôle of the number the client last wrote
 * to (so the reply leaves from that number, inside its 24-hour window), otherwise the
 * pôle of its adviser (a conversation started from the app), otherwise none.
 */
export function conversationPoleOf(
  conv: { lastInboundPhoneNumberId: string | null },
  ownerTeamName: string | null | undefined,
  poles: Record<string, RouteKey>
): RouteKey | null {
  if (conv.lastInboundPhoneNumberId) return poleOfNumber(conv.lastInboundPhoneNumberId, poles);
  return routeKeyFor(ownerTeamName ?? null, null);
}

export async function conversationPole(conv: { lastInboundPhoneNumberId: string | null; ownerUserId: string | null }): Promise<RouteKey | null> {
  const [settings, owner] = await Promise.all([
    conv.lastInboundPhoneNumberId ? loadWaAzzurSettings() : Promise.resolve(null),
    !conv.lastInboundPhoneNumberId && conv.ownerUserId
      ? prisma.user.findUnique({ where: { id: conv.ownerUserId }, select: { team: { select: { nom: true } } } })
      : Promise.resolve(null),
  ]);
  return conversationPoleOf(conv, owner?.team?.nom, settings?.poles ?? {});
}

/** The number to send from for `pole`, or a 503 when sending is not configured (nothing is recorded then). */
export async function assertSendConfigured(pole: RouteKey | null = null): Promise<WaNumber> {
  const number = await sendingNumberForPole(pole);
  if (!number.configured) throw new ApiError(503, `${number.label} : Phone Number ID non configuré`);
  if (!accessToken()) throw new ApiError(503, "WhatsApp n'est pas encore configuré (WHATSAPP_ACCESS_TOKEN manquant)");
  return number;
}

/** The adviser side's last message in a conversation that did not fail (null: none). */
export async function lastOutboundAt(conversationId: string): Promise<Date | null> {
  const last = await prisma.waMessage.findFirst({
    where: { conversationId, direction: "OUT", status: { not: "failed" } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  return last?.createdAt ?? null;
}

/** Same, for many conversations at once (the list). */
export async function lastOutboundAtMany(ids: string[]): Promise<Map<string, Date>> {
  if (!ids.length) return new Map();
  const rows = await prisma.waMessage.groupBy({
    by: ["conversationId"],
    where: { conversationId: { in: ids }, direction: "OUT", status: { not: "failed" } },
    _max: { createdAt: true },
  });
  return new Map(rows.filter((r) => r._max.createdAt).map((r) => [r.conversationId, r._max.createdAt as Date]));
}

export async function sendInConversation(
  conv: { id: string; waId: string; lastInboundAt: Date | null; lastInboundPhoneNumberId: string | null; ownerUserId: string | null },
  req: SendRequest,
  senderId: string
) {
  // A missing token is a configuration problem, not a message that failed: nothing is recorded.
  const number = await assertSendConfigured(await conversationPole(conv));
  // A template exists only in the WhatsApp Business Account it was approved in.
  if (req.type === "template" && req.wabaId && number.wabaId && req.wabaId !== number.wabaId) {
    throw badRequest(`Le modèle ${req.templateName} n'existe pas sur le numéro qui écrit à ce client (${number.label})`);
  }

  // What may be sent now (src/lib/whatsapp/rules.ts composerState), checked first so the
  // user gets a clear reason: free text and files only inside the client's 24-hour window
  // (Meta's rule); after a template, nothing more until the client answers.
  const { state } = composerState(conv, await lastOutboundAt(conv.id), number.phoneNumberId);
  const free = req.type === "template" && req.free;
  if (state === "awaiting_reply" && !free) {
    throw new ApiError(
      409,
      "En attente de la réponse du client : un message lui a déjà été envoyé. La conversation s'ouvrira dès qu'il répondra."
    );
  }
  if (req.type !== "template" && state !== "open") {
    throw new ApiError(
      409,
      "Fenêtre de 24 h fermée sur le numéro actif : seul un modèle (template) peut être envoyé."
    );
  }

  // The client asked not to be written to any more: only an answer to them is allowed.
  if (free && state !== "open" && (await isOptedOut(conv.waId))) {
    throw new ApiError(409, "Ce client a demandé à ne plus recevoir de messages (STOP) : vous pourrez lui répondre s'il vous réécrit.");
  }

  // A person writes: the automatic welcome (src/lib/whatsapp/welcome.ts) stops here for good.
  await stopWelcomeForManual(conv.id);

  const body =
    req.type === "text"
      ? req.body
      : req.type === "media"
        ? outboundBody(req.file, req.caption)
        : req.rendered ?? `[Modèle ${req.templateName}]${req.params.length ? " " + req.params.join(" · ") : ""}`;

  // Wrapped: on a database from before a new wa_messages column, the column is added
  // and the row created again (nothing has been sent to Meta yet at this point).
  const saved = await withWhatsAppTables(() => prisma.waMessage.create({
    data: {
      conversationId: conv.id,
      direction: "OUT",
      type: req.type === "media" ? req.file.kind : req.type,
      body,
      templateName: req.type === "template" ? req.templateName : null,
      templateLanguage: req.type === "template" ? req.language : null,
      templateParams: req.type === "template" ? req.params : undefined,
      phoneNumberId: number.phoneNumberId,
      status: "pending",
      sentById: senderId,
      ...(req.type === "media" ? { mediaMime: req.file.mime, mediaFilename: req.file.filename } : {}),
    },
  }));

  let result: Awaited<ReturnType<typeof sendMessage>>;
  if (req.type === "media") {
    // The file is kept with the message (shown and downloadable in the app), then given to Meta.
    await prisma.waMedia.create({
      data: { messageId: saved.id, mime: req.file.mime, size: req.file.data.length, data: req.file.data },
    });
    const uploaded = await uploadMedia(number.phoneNumberId, req.file);
    if (uploaded.ok) {
      await prisma.waMessage.update({ where: { id: saved.id }, data: { mediaId: uploaded.id } });
      result = await sendMessage(number.phoneNumberId, conv.waId, {
        kind: "media",
        mediaType: req.file.kind,
        id: uploaded.id,
        caption: req.caption || undefined,
        filename: req.file.filename,
      });
    } else {
      result = uploaded;
    }
  } else {
    const out: OutgoingMessage =
      req.type === "text"
        ? { kind: "text", body: req.body }
        : { kind: "template", name: req.templateName, language: req.language, params: req.params };
    result = await sendMessage(number.phoneNumberId, conv.waId, out);
  }

  const now = new Date();
  const message = await prisma.waMessage.update({
    where: { id: saved.id },
    data: result.ok
      ? { waMessageId: result.waMessageId, status: "sent", statusAt: now }
      : { status: "failed", statusAt: now, errorCode: result.code, errorTitle: result.title },
  });
  await prisma.waConversation.update({
    where: { id: conv.id },
    data: { lastMessageAt: now, lastMessagePreview: preview(body) },
  });

  if (!result.ok) throw new ApiError(result.status, `Envoi refusé : ${result.title}`);
  return message;
}
