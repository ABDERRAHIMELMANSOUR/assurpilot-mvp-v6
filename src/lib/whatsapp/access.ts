// src/lib/whatsapp/access.ts
//
// Which company's WhatsApp an account may use. ALM's WhatsApp is for the ALM teams, CPA's
// for the CPA teams, and administrators see both:
//
//   ADMINISTRATEUR          everything;
//   coach / conseiller      the WhatsApp of the company in their team's name ("Équipe auto
//                           ALM" -> ALM, src/lib/entity.ts), once that company has a number;
//   team missing / unknown  nothing.
//
// ALM is in service. CPA has no number yet, so CPA accounts have no WhatsApp at all; it
// opens by itself for them once a CPA number is configured (WHATSAPP_SANTE_CPA_... or
// WHATSAPP_AUTO_CPA_PHONE_NUMBER_ID, or a number set to a CPA pôle on /admin/whatsapp/config).
//
// The team is read from the database on every request, never from the session, so moving
// someone to another team applies at once. Enforced on the server (src/lib/whatsapp/scope.ts
// and the WhatsApp routes); hiding the menu is only a convenience.
import { prisma } from "@/lib/prisma";
import { forbidden, type SessionUser } from "@/lib/api";
import { entityOfTeamName, type Entity } from "@/lib/entity";
import type { RouteKey } from "@/lib/azzurRouting";
import { allNumbers } from "@/lib/whatsapp/config";
import { loadWaAzzurSettings, poleOfNumber } from "@/lib/whatsapp/azzur";

export const NO_WHATSAPP_MESSAGE = "WhatsApp n'est pas ouvert pour votre équipe";

type Poles = Record<string, RouteKey>;

export function entityOfPole(pole: RouteKey): Entity {
  return pole.endsWith("_CPA") ? "CPA" : "ALM";
}

/** The company of the business number a client wrote to. */
export function entityOfNumber(phoneNumberId: string, poles: Poles): Entity {
  return entityOfPole(poleOfNumber(phoneNumberId, poles));
}

/** phone_number_id of the configured CPA numbers. Every other number is ALM's. */
export function cpaNumberIds(poles: Poles): string[] {
  return allNumbers()
    .filter((n) => n.configured && entityOfNumber(n.phoneNumberId, poles) === "CPA")
    .map((n) => n.phoneNumberId);
}

/** Whether this company's teams have a WhatsApp to use. */
export function entityHasWhatsApp(entity: Entity | null, cpaNumbers: string[]): entity is Entity {
  if (entity === "ALM") return true;
  return entity === "CPA" && cpaNumbers.length > 0;
}

export type WhatsAppAccess =
  | { all: true }
  | { all: false; entity: Entity; cpaNumbers: string[] };

/** The user's WhatsApp access, or null when they have none. */
export async function whatsappAccessFor(user: Pick<SessionUser, "userId" | "role">): Promise<WhatsAppAccess | null> {
  if (user.role === "ADMINISTRATEUR") return { all: true };
  const [me, settings] = await Promise.all([
    prisma.user.findUnique({ where: { id: user.userId }, select: { team: { select: { nom: true } } } }),
    loadWaAzzurSettings(),
  ]);
  const entity = entityOfTeamName(me?.team?.nom);
  const cpaNumbers = cpaNumberIds(settings.poles);
  return entityHasWhatsApp(entity, cpaNumbers) ? { all: false, entity, cpaNumbers } : null;
}

/** For API routes: the access, or a thrown 403. */
export async function requireWhatsApp(user: SessionUser): Promise<WhatsAppAccess> {
  const access = await whatsappAccessFor(user);
  if (!access) throw forbidden(NO_WHATSAPP_MESSAGE);
  return access;
}

/** Keeps the people whose team has a WhatsApp: the only ones a conversation may be given to. */
export async function withWhatsAppOnly<T extends { team: { nom: string } | null }>(people: T[]): Promise<T[]> {
  const cpaNumbers = cpaNumberIds((await loadWaAzzurSettings()).poles);
  return people.filter((p) => entityHasWhatsApp(entityOfTeamName(p.team?.nom), cpaNumbers));
}

/**
 * Refuses to give a conversation to someone of the other company, or without WhatsApp.
 * The conversation's company is the one of the number the client last wrote to, else the
 * one of its current owner; a brand-new conversation has none yet.
 */
export async function assertWhatsAppTarget(
  conv: { lastInboundPhoneNumberId?: string | null; ownerUserId: string | null },
  targetTeamName: string | null | undefined
): Promise<void> {
  const [{ poles }, owner] = await Promise.all([
    loadWaAzzurSettings(),
    !conv.lastInboundPhoneNumberId && conv.ownerUserId
      ? prisma.user.findUnique({ where: { id: conv.ownerUserId }, select: { team: { select: { nom: true } } } })
      : Promise.resolve(null),
  ]);
  const target = entityOfTeamName(targetTeamName);
  if (!entityHasWhatsApp(target, cpaNumberIds(poles))) throw forbidden("WhatsApp n'est pas ouvert pour l'équipe de ce conseiller");
  const entity = conv.lastInboundPhoneNumberId ? entityOfNumber(conv.lastInboundPhoneNumberId, poles) : entityOfTeamName(owner?.team?.nom);
  if (entity && entity !== target) throw forbidden(`Conversation ${entity} : elle ne peut être confiée qu'à une équipe ${entity}`);
}
