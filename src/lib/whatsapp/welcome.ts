// src/lib/whatsapp/welcome.ts
//
// Automatic welcome of a client who opens a WhatsApp conversation, written on behalf of the
// adviser the conversation is assigned to (wording and states: src/lib/whatsapp/welcomeRules.ts).
//
//   1. the client's first message: "it's <adviser>", messages or phone appointment?
//      (two reply buttons; the same text alone if Meta refuses the buttons);
//   2. "messages": the automation stops, the adviser answers by hand;
//      "phone appointment": which day and time suits them?
//      Only a real time is confirmed: "ok" or a day without an hour is asked again, once, and
//      anything else (a question, a refusal, "are you an AI?") goes to the adviser;
//   3. the slot given: confirmed with the number they will call
//      from (users.phoneNumber, their direct line; else WHATSAPP_WELCOME_FALLBACK_PHONE; else
//      no number), the slot is saved on the conversation (shown to the adviser), manual mode.
//
// Guards:
//   - only a conversation the CLIENT opened, at its very start (created less than 30 minutes
//     before, no message from us yet), never one started from "Nouvelle conversation";
//   - one state per conversation (wa_conversations.welcomeState), set once and only moved
//     forward with a compare-and-set, so two webhooks never send a step twice and the journey
//     never starts again;
//   - no adviser yet: waits (WAITING_OWNER) and starts when one is assigned within 2 hours,
//     otherwise nothing is sent;
//   - any message written by a person in the conversation ends it at once (MANUAL), and so
//     does an answer that is not clearly one of the two choices, or 24 h without answer;
//   - only inside the client's 24-hour window, from the number the client wrote to;
//   - OFF by default: switch in /admin/whatsapp/config (setting:whatsappWelcomeEnabled), and
//     WHATSAPP_WELCOME_DISABLED=1 stops everything whatever the switch says.
// The same steps answer the NRP message sent after a call (src/lib/whatsapp/afterCall.ts,
// welcomeSource AFTER_CALL), under that feature's own switch.
// It runs after Meta has its answer (waitUntil) and never throws: a failure here can not
// break the webhook, the AZZUR fiche, the qualification or anything else.
import { waitUntil } from "@vercel/functions";
import { prisma } from "@/lib/prisma";
import { accessToken } from "@/lib/whatsapp/config";
import { sendMessage, type OutgoingMessage, type SendResult } from "@/lib/whatsapp/graph";
import { preview, serviceWindow } from "@/lib/whatsapp/rules";
import { conversationPole, adviserName } from "@/lib/whatsapp/send";
import { sendingNumberForPole } from "@/lib/whatsapp/config";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { isOptedOut } from "@/lib/whatsapp/optout";
import { AFTER_CALL_SOURCE, afterCallActive } from "@/lib/whatsapp/afterCall";
import {
  WELCOME_ASSIGN_MAX_MS, WELCOME_BUTTONS, WELCOME_NEW_CONVERSATION_MS, WELCOME_STEP_MAX_MS,
  askAgainText, askSlotText, asksIfAutomated, cleanSlot, clientFirstName, confirmText, formatAdviserPhone, greetingText, hourAnswer, isActiveWelcome, namesDay, parseWelcomeChoice, readSlot,
  type WelcomeState,
} from "@/lib/whatsapp/welcomeRules";

const ENABLED_KEY = "setting:whatsappWelcomeEnabled";

/** WHATSAPP_WELCOME_DISABLED=1 (or true): the emergency stop, whatever the admin switch says. */
export function welcomeKilled(): boolean {
  const v = (process.env.WHATSAPP_WELCOME_DISABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

export async function loadWelcomeEnabled(): Promise<boolean> {
  const row = await prisma.azzurRoute.findUnique({ where: { key: ENABLED_KEY } });
  return row?.url === "true";
}

export async function saveWelcomeEnabled(enabled: boolean, by: string): Promise<void> {
  const url = enabled ? "true" : "false";
  await prisma.azzurRoute.upsert({ where: { key: ENABLED_KEY }, create: { key: ENABLED_KEY, url, updatedById: by }, update: { url, updatedById: by } });
}

/** The number the adviser will call from, as shown to the client ("" when none is known). */
export function fallbackPhone(): string {
  return formatAdviserPhone(process.env.WHATSAPP_WELCOME_FALLBACK_PHONE);
}

type Conv = {
  id: string;
  waId: string;
  clientName: string;
  ownerUserId: string | null;
  initiatedById: string | null;
  createdAt: Date;
  lastInboundAt: Date | null;
  lastInboundPhoneNumberId: string | null;
  welcomeState: string | null;
  welcomeAt: Date | null;
  welcomeSource: string | null;
  welcomeDetail: string | null;
  callbackSlot: string | null;
};

const CONV_SELECT = {
  id: true, waId: true, clientName: true, ownerUserId: true, initiatedById: true, createdAt: true,
  lastInboundAt: true, lastInboundPhoneNumberId: true, welcomeState: true, welcomeAt: true, welcomeSource: true,
  welcomeDetail: true, callbackSlot: true,
} as const;

/**
 * Moves the state from `from` to `to` only if it is still `from` (null included): the one
 * webhook that wins sends the step, the others do nothing.
 */
async function claim(id: string, from: string | null, to: WelcomeState, detail: string | null = null, extra: Record<string, unknown> = {}): Promise<boolean> {
  const r = await prisma.waConversation.updateMany({
    where: { id, welcomeState: from },
    data: { welcomeState: to, welcomeAt: new Date(), welcomeDetail: detail, ...extra },
  });
  return r.count === 1;
}

async function setState(id: string, to: WelcomeState, detail: string | null) {
  await prisma.waConversation.update({ where: { id }, data: { welcomeState: to, welcomeAt: new Date(), welcomeDetail: detail } });
}

/** Sends one message of the welcome from the number the client wrote to, and records it. */
async function sendStep(conv: Conv, step: string, body: string, msg: OutgoingMessage): Promise<SendResult> {
  if (!accessToken()) return { ok: false, code: "config", title: "WHATSAPP_ACCESS_TOKEN manquant", status: 503 };
  const number = await sendingNumberForPole(await conversationPole(conv));
  if (!number.configured) return { ok: false, code: "config", title: `${number.label} : Phone Number ID non configuré`, status: 503 };
  // Free-form messages only inside the window the client opened on this very number.
  if (!serviceWindow(conv, number.phoneNumberId).open) {
    return { ok: false, code: "window", title: "fenêtre de 24 h fermée sur le numéro d'envoi", status: 409 };
  }
  const saved = await prisma.waMessage.create({
    data: {
      conversationId: conv.id,
      direction: "OUT",
      type: msg.kind === "buttons" ? "interactive" : "text",
      body,
      phoneNumberId: number.phoneNumberId,
      status: "pending",
      autoStep: step,
    },
    select: { id: true },
  });
  const result = await sendMessage(number.phoneNumberId, conv.waId, msg);
  const now = new Date();
  await prisma.waMessage.update({
    where: { id: saved.id },
    data: result.ok
      ? { waMessageId: result.waMessageId, status: "sent", statusAt: now }
      : { status: "failed", statusAt: now, errorCode: result.code, errorTitle: result.title },
  });
  if (result.ok) {
    await prisma.waConversation.update({ where: { id: conv.id }, data: { lastMessageAt: now, lastMessagePreview: preview(body) } });
  }
  return result;
}

/** Step 1, once the conversation has an adviser. */
async function greet(conv: Conv, from: string | null): Promise<void> {
  const adviser = await adviserName(conv.ownerUserId);
  if (!adviser) {
    await claim(conv.id, from, "SKIPPED", "nom du conseiller introuvable");
    return;
  }
  if (!(await claim(conv.id, from, "ASKED"))) return;
  const texts = { adviser, client: clientFirstName(conv.clientName) };
  const text = greetingText(texts);
  const buttonsLine = WELCOME_BUTTONS.map((b) => `[${b.title}]`).join(" ");
  let result = await sendStep(conv, "greeting", `${text}\n\n${buttonsLine}`, { kind: "buttons", body: text, buttons: WELCOME_BUTTONS });
  if (!result.ok && result.code !== "window" && result.code !== "config") {
    // Buttons refused: the same question in plain text.
    result = await sendStep(conv, "greeting", text, { kind: "text", body: text });
  }
  if (!result.ok) await setState(conv.id, result.code === "window" ? "SKIPPED" : "FAILED", result.title.slice(0, 300));
}

/** The client's messages received since the automation's last step (reactions left out). */
async function answersSince(conv: Conv): Promise<{ type: string; body: string; createdAt: Date }[]> {
  if (!conv.welcomeAt) return [];
  // Meta's timestamps are whole seconds: a message typed before our step arrived is older.
  const since = new Date(Math.floor(conv.welcomeAt.getTime() / 1000) * 1000);
  const rows = await prisma.waMessage.findMany({
    where: { conversationId: conv.id, direction: "IN", createdAt: { gte: since }, type: { not: "reaction" } },
    orderBy: { createdAt: "asc" },
    select: { type: true, body: true, createdAt: true },
  });
  return rows;
}

/**
 * A client often sends two messages in a row ("Bonjour" then their question): one that
 * reaches us within this delay after the greeting was typed before reading it, so if it is
 * not a choice it does not end the automation. A tap on a button always counts.
 */
const TYPED_BEFORE_READING_MS = 60_000;

const TEXT_TYPES = new Set(["text", "button", "interactive"]);

async function onAnswer(conv: Conv): Promise<void> {
  if (conv.welcomeAt && Date.now() - conv.welcomeAt.getTime() > WELCOME_STEP_MAX_MS) {
    await claim(conv.id, conv.welcomeState, "EXPIRED", "pas de réponse du client sous 24 h");
    return;
  }
  const answers = await answersSince(conv);
  if (!answers.length) return;

  if (answers.some((a) => TEXT_TYPES.has(a.type) && asksIfAutomated(a.body))) {
    await claim(conv.id, conv.welcomeState, "MANUAL", AUTOMATED_QUESTION_DETAIL);
    return;
  }

  if (conv.welcomeState === "ASKED") {
    // The latest clear choice wins; otherwise, a message read after the greeting means the
    // client is simply writing: the adviser takes over.
    const choices = answers.map((a) => (TEXT_TYPES.has(a.type) ? parseWelcomeChoice(a.body) : null));
    const choice = [...choices].reverse().find((c) => c !== null) ?? null;
    const askedAt = conv.welcomeAt?.getTime() ?? 0;
    const writing = answers.some((a, i) => choices[i] === null && a.createdAt.getTime() > askedAt + TYPED_BEFORE_READING_MS);
    if (!choice && !writing) return;
    if (choice === "MESSAGES") {
      await claim(conv.id, "ASKED", "MESSAGES", "le client préfère continuer par messages");
    } else if (choice === "CALL") {
      if (!(await claim(conv.id, "ASKED", "ASKED_SLOT"))) return;
      // "Appelez-moi mardi à 14h": the time is already there, it is not asked again.
      const said = answers[choices.lastIndexOf("CALL")].body;
      const reading = readSlot(said);
      if (reading.kind === "SLOT") await confirmSlot(conv, said, reading.when);
      else if (reading.kind === "DAY") await askAgain(conv, said, reading.when);
      else {
        const text = askSlotText();
        const r = await sendStep(conv, "ask_slot", text, { kind: "text", body: text });
        if (!r.ok) await setState(conv.id, "FAILED", r.title.slice(0, 300));
      }
    } else {
      await claim(conv.id, "ASKED", "MANUAL", "réponse du client autre qu'un des deux choix");
    }
    return;
  }

  if (conv.welcomeState === "ASKED_SLOT") {
    // The tap on "RDV téléphonique" itself may fall in the same second as this step.
    const slotAnswers = answers.filter((a) => !WELCOME_BUTTONS.some((b) => b.title === a.body.trim()));
    if (!slotAnswers.length) return;
    if (slotAnswers.some((a) => !TEXT_TYPES.has(a.type))) {
      await claim(conv.id, "ASKED_SLOT", "MANUAL", "créneau non lisible (message non texte)");
      return;
    }
    const askedAgain = conv.welcomeDetail === ASKED_AGAIN_DETAIL;
    // "mardi" then "14h" in two messages is one answer.
    // Left out when there is something else: a bare "ok", and the day already kept (Meta's
    // whole seconds can bring it back here).
    const telling = slotAnswers.filter((a) => readSlot(a.body).kind !== "ACK" && !(askedAgain && cleanSlot(a.body) === conv.callbackSlot));
    const said = (telling.length ? telling : slotAnswers).map((a) => (askedAgain ? hourAnswer(a.body) : a.body)).join(" ");
    const reading = readSlot(said);
    const day = askedAgain ? conv.callbackSlot : null; // the day given before we asked the hour
    if (reading.kind === "SLOT") {
      const whole = day && !namesDay(said) ? `${day} ${said}` : said;
      const both = readSlot(whole);
      await confirmSlot(conv, whole, both.kind === "SLOT" ? both.when : reading.when);
    } else if (reading.kind === "MESSAGES") {
      await claim(conv.id, "ASKED_SLOT", "MESSAGES", "le client préfère continuer par messages", { callbackSlot: null, callbackSlotAt: null });
    } else if (reading.kind === "OTHER") {
      await claim(conv.id, "ASKED_SLOT", "MANUAL", "réponse sans créneau clair : à reprendre par le conseiller");
    } else if (!askedAgain) {
      await askAgain(conv, reading.kind === "DAY" ? said : null, reading.kind === "DAY" ? reading.when : null);
    } else if (reading.kind === "DAY" && (!day || !day.includes(said))) {
      // Already asked twice: the day alone is enough, the adviser settles the hour.
      await confirmSlot(conv, said, reading.when || "à ce moment-là");
    }
    // Another "ok" after the second question: nothing more is sent, the hour is still awaited.
  }
}

/** welcomeDetail of an ASKED_SLOT conversation whose slot was asked a second time (never a third). */
const ASKED_AGAIN_DETAIL = "créneau redemandé";
const AUTOMATED_QUESTION_DETAIL = "le client demande s'il parle à une IA : à vous de lui répondre";

/** Asks the missing day or hour, once; a day already given is kept for the adviser. */
async function askAgain(conv: Conv, dayAsWritten: string | null, day: string | null): Promise<void> {
  const won = await prisma.waConversation.updateMany({
    where: { id: conv.id, welcomeState: "ASKED_SLOT", welcomeDetail: null },
    data: {
      welcomeAt: new Date(),
      welcomeDetail: ASKED_AGAIN_DETAIL,
      ...(dayAsWritten ? { callbackSlot: cleanSlot(dayAsWritten), callbackSlotAt: new Date() } : {}),
    },
  });
  if (won.count !== 1) return;
  const text = askAgainText(day);
  const r = await sendStep(conv, "ask_slot_again", text, { kind: "text", body: text });
  if (!r.ok) await setState(conv.id, "FAILED", r.title.slice(0, 300));
}

/** Saves the slot as the client wrote it and confirms the call. */
async function confirmSlot(conv: Conv, asWritten: string, when: string): Promise<void> {
  const saved = { callbackSlot: cleanSlot(asWritten), callbackSlotAt: new Date() };
  const owner = conv.ownerUserId
    ? await prisma.user.findUnique({ where: { id: conv.ownerUserId }, select: { phoneNumber: true } })
    : null;
  if (!owner) {
    await claim(conv.id, "ASKED_SLOT", "MANUAL", "pas de conseiller pour confirmer le créneau", saved);
    return;
  }
  if (!(await claim(conv.id, "ASKED_SLOT", "CALLBACK", null, saved))) return;
  const text = confirmText(when, formatAdviserPhone(owner.phoneNumber) || fallbackPhone());
  const r = await sendStep(conv, "confirm", text, { kind: "text", body: text });
  // The slot stays saved for the adviser even if the confirmation could not leave.
  if (!r.ok) await prisma.waConversation.update({ where: { id: conv.id }, data: { welcomeDetail: `confirmation non envoyée : ${r.title}`.slice(0, 300) } });
}

/**
 * Which journeys may run: the welcome of new clients (its own switch), and the answers to the
 * NRP message sent after a call (src/lib/whatsapp/afterCall.ts, its own switch).
 */
type Allowed = { welcome: boolean; afterCall: boolean };

/** One conversation that just received a client message, or was just assigned. */
async function runOne(id: string, reason: "inbound" | "assigned", allowed: Allowed): Promise<void> {
  const conv = await prisma.waConversation.findUnique({ where: { id }, select: CONV_SELECT });
  if (!conv) return;
  // A number on the STOP list never gets an automatic message: the client is left to the adviser.
  if (conv.welcomeState === null || conv.welcomeState === "WAITING_OWNER" || conv.welcomeState === "ASKED" || conv.welcomeState === "ASKED_SLOT") {
    if (await isOptedOut(conv.waId)) {
      await claim(id, conv.welcomeState, conv.welcomeState === null || conv.welcomeState === "WAITING_OWNER" ? "SKIPPED" : "MANUAL", "STOP du client");
      return;
    }
  }
  if (conv.welcomeSource === AFTER_CALL_SOURCE) {
    // Started by the NRP message: only its answers, under the after-call switch.
    if (allowed.afterCall && reason === "inbound" && (conv.welcomeState === "ASKED" || conv.welcomeState === "ASKED_SLOT")) await onAnswer(conv);
    return;
  }
  if (!allowed.welcome) return;

  if (conv.welcomeState === null) {
    if (reason !== "inbound") return;
    // Only the very start of a conversation the client opened.
    const outs = await prisma.waMessage.count({ where: { conversationId: id, direction: "OUT" } });
    if (conv.initiatedById || outs > 0) {
      await claim(id, null, "SKIPPED", conv.initiatedById ? "conversation lancée par un conseiller" : "déjà en cours");
      return;
    }
    if (Date.now() - conv.createdAt.getTime() > WELCOME_NEW_CONVERSATION_MS) {
      await claim(id, null, "SKIPPED", "conversation antérieure à l'accueil automatique");
      return;
    }
    if (!conv.ownerUserId) {
      await claim(id, null, "WAITING_OWNER", "pas encore de conseiller");
      return;
    }
    await greet(conv, null);
    return;
  }

  if (conv.welcomeState === "WAITING_OWNER") {
    if (!conv.ownerUserId) return;
    const outs = await prisma.waMessage.count({ where: { conversationId: id, direction: "OUT" } });
    const fresh = !!conv.lastInboundAt && Date.now() - conv.createdAt.getTime() <= WELCOME_ASSIGN_MAX_MS;
    if (outs > 0 || !fresh) {
      await claim(id, "WAITING_OWNER", "SKIPPED", outs > 0 ? "le conseiller a déjà écrit" : "conseiller attribué plus de 2 h après le premier message");
      return;
    }
    await greet(conv, "WAITING_OWNER");
    return;
  }

  if (reason === "inbound" && (conv.welcomeState === "ASKED" || conv.welcomeState === "ASKED_SLOT")) await onAnswer(conv);
}

/** Runs the welcome for these conversations now (the webhook goes through scheduleWhatsAppWelcome). */
export async function runWhatsAppWelcome(ids: string[], reason: "inbound" | "assigned"): Promise<void> {
  try {
    const allowed: Allowed = {
      welcome: !welcomeKilled() && (await loadWelcomeEnabled()),
      afterCall: await afterCallActive(),
    };
    if (!allowed.welcome && !allowed.afterCall) return;
    for (const id of ids) {
      try {
        await withWhatsAppTables(() => runOne(id, reason, allowed));
      } catch (error) {
        console.error(`[whatsapp] welcome ${id}:`, error instanceof Error ? error.message : error);
      }
    }
  } catch (error) {
    console.error("[whatsapp] welcome:", error instanceof Error ? error.message : error);
  }
}

/** Runs the welcome steps after the response (waitUntil); returns at once. */
export function scheduleWhatsAppWelcome(conversationIds: string[], reason: "inbound" | "assigned" = "inbound"): void {
  const ids = Array.from(new Set(conversationIds));
  if (!ids.length) return;
  const work = runWhatsAppWelcome(ids, reason);
  try {
    waitUntil(work);
  } catch {
    // Outside a Vercel request (local dev): the promise still runs.
  }
}

export { isActiveWelcome };
export { stopWelcomeForManual } from "@/lib/whatsapp/welcomeStop";
