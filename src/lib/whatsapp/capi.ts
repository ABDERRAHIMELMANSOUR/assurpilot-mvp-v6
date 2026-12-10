// src/lib/whatsapp/capi.ts
//
// Qualified WhatsApp leads reported to Meta, so the ad campaigns learn which
// clients are worth it: Conversions API for business messaging
// (POST /{dataset-id}/events, action_source "business_messaging").
//
// Meta links the event to the ad click through the click id (ctwa_clid) it put
// in the client's first message from a "click to WhatsApp" ad (stored by
// src/lib/whatsapp/store.ts). No name, number or message text is sent.
//
// The event names the WhatsApp Business Account of the number the client wrote to
// (Santé and Auto are two accounts). Meta expects the dataset linked to that account
// (GET /{waba-id}/dataset returns it), and a token with whatsapp_business_manage_events.
//
// Configuration (nothing is sent while no dataset is set):
//   META_CAPI_DATASET_ID       the dataset (pixel) of the ads, Events Manager
//   META_CAPI_DATASETS         optional JSON, a dataset per WhatsApp Business Account when
//                              they differ, e.g. {"4544900865755471":"<dataset id>"}
//   META_CAPI_ACCESS_TOKEN     optional; a token allowed on that dataset (default: WHATSAPP_ACCESS_TOKEN)
//   META_CAPI_TEST_EVENT_CODE  optional; sends to Events Manager's "Test events" tab only
//   META_CAPI_EVENTS           optional JSON, qualification -> Meta event,
//                              default {"INTERESSE":"QualifiedLead"} (others are not sent)
import { prisma } from "@/lib/prisma";
import { accessToken, graphVersion, numberForPhoneNumberId, waNumber } from "@/lib/whatsapp/config";
import { isLeadStatus, type LeadStatus } from "@/lib/whatsapp/rules";

function env(name: string): string {
  return (process.env[name] ?? "").trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

const EVENT_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,49}$/;

/** Qualification -> Meta event name, from META_CAPI_EVENTS (default: only "Intéressé" is sent). */
export function capiEventMap(raw = env("META_CAPI_EVENTS")): Partial<Record<LeadStatus, string>> {
  const fallback = { INTERESSE: "QualifiedLead" };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Record<LeadStatus, string>> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isLeadStatus(k) && typeof v === "string" && EVENT_NAME_RE.test(v)) out[k] = v;
    }
    return out;
  } catch {
    console.error("[whatsapp] META_CAPI_EVENTS is not valid JSON; default used");
    return fallback;
  }
}

/** Dataset per WhatsApp Business Account, from META_CAPI_DATASETS. */
export function capiDatasets(raw = env("META_CAPI_DATASETS")): Record<string, string> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
      if (/^\d+$/.test(k) && /^\d+$/.test(id)) out[k] = id;
    }
    return out;
  } catch {
    console.error("[whatsapp] META_CAPI_DATASETS is not valid JSON; ignored");
    return {};
  }
}

/**
 * Where an event goes: the WhatsApp Business Account of the number the client wrote to
 * (default: the main number's), and that account's dataset.
 */
export function capiConfig(phoneNumberId?: string | null) {
  const wabaId = numberForPhoneNumberId(phoneNumberId)?.wabaId || waNumber("PRIMARY").wabaId;
  const datasetId = (wabaId && capiDatasets()[wabaId]) || env("META_CAPI_DATASET_ID");
  const token = env("META_CAPI_ACCESS_TOKEN") || accessToken();
  return {
    datasetId,
    token,
    wabaId,
    testCode: env("META_CAPI_TEST_EVENT_CODE"),
    configured: !!(datasetId && token && wabaId),
  };
}

export type CapiOutcome = { status: "sent" | "failed" | "skipped"; eventName: string | null; detail: string };

const TIMEOUT_MS = 10_000;

/**
 * Reports a qualification to Meta when it maps to an event, and journals the attempt
 * (wa_conversion_events). Never throws: the qualification itself is already saved.
 * An event already sent for this client is not sent again (and Meta deduplicates on event_id).
 */
export async function reportLeadToMeta(
  conv: { id: string; ctwaClid: string | null; lastInboundPhoneNumberId: string | null },
  leadStatus: LeadStatus,
  actorId: string
): Promise<CapiOutcome> {
  const eventName = capiEventMap()[leadStatus] ?? null;
  if (!eventName) return { status: "skipped", eventName: null, detail: "Qualification non transmise à Meta" };

  const cfg = capiConfig(conv.lastInboundPhoneNumberId);
  const eventId = `wa-${conv.id}-${eventName}`;
  const record = async (o: CapiOutcome) => {
    try {
      await prisma.waConversionEvent.create({
        data: { conversationId: conv.id, eventName, leadStatus, status: o.status, detail: o.detail.slice(0, 300), eventId, actorId },
      });
    } catch (error) {
      console.error("[whatsapp] conversion journal:", error instanceof Error ? error.message : error);
    }
    return o;
  };

  const already = await prisma.waConversionEvent.findFirst({
    where: { conversationId: conv.id, eventName, status: "sent" },
    select: { createdAt: true },
  });
  if (already) return { status: "skipped", eventName, detail: "Déjà transmis à Meta pour ce client" };

  if (!conv.ctwaClid) return record({ status: "skipped", eventName, detail: "Client non venu d'une publicité Meta (pas d'identifiant de clic)" });
  if (!cfg.configured) {
    return record({
      status: "skipped",
      eventName,
      detail: !cfg.datasetId ? "Conversions API non configurée (META_CAPI_DATASET_ID)" : !cfg.wabaId ? "WHATSAPP_WABA_ID manquant" : "Jeton d'accès manquant",
    });
  }

  const payload: Record<string, unknown> = {
    data: [
      {
        event_name: eventName,
        event_time: Math.floor(Date.now() / 1000),
        event_id: eventId,
        action_source: "business_messaging",
        messaging_channel: "whatsapp",
        user_data: { whatsapp_business_account_id: cfg.wabaId, ctwa_clid: conv.ctwaClid },
        custom_data: { lead_status: leadStatus },
      },
    ],
  };
  if (cfg.testCode) payload.test_event_code = cfg.testCode;

  try {
    const res = await fetch(`https://graph.facebook.com/${graphVersion()}/${encodeURIComponent(cfg.datasetId)}/events`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as { events_received?: number; error?: { message?: string; error_user_msg?: string } } | null;
    if (res.ok && (data?.events_received ?? 0) > 0) {
      return record({ status: "sent", eventName, detail: cfg.testCode ? "Envoyé (événement de test)" : "Envoyé à Meta" });
    }
    return record({ status: "failed", eventName, detail: `Meta : ${data?.error?.error_user_msg || data?.error?.message || res.status}` });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return record({ status: "failed", eventName, detail: timedOut ? "Meta n'a pas répondu à temps" : "Meta injoignable" });
  }
}
