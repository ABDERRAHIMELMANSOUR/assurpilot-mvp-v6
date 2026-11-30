// src/lib/ringoverEndpoint.ts
//
// Handler shared by the PUBLIC Ringover webhook routes:
//   /api/ringover/ringing   -> "Appels entrants qui sonnent": the call is created « En cours » in
//                              AssurPilot AND sent to the CRM at once, before anyone answers.
//   /api/ringover/answered  -> "Appels décrochés": status « Répondu » only, nothing sent.
//   /api/ringover/ended     -> "Appels raccrochés" (and "Appels manqués"): end time, duration,
//                              « Manqué » at once when nobody answered; nothing sent.
// The CRM gets ONE fiche per call (Ringover call_id), on its first ring, whatever the number of
// agents or lines it rings and whatever Ringover resends: the call's lock and its "pushed" mark
// (src/lib/keyyoCalls.ts) make every later event a status update.
// The After-Call Work webhook (the existing n8n workflow) is not touched.
//
// ONLY THREE THINGS are taken from Ringover and kept: the adviser's number (the number called,
// to_number), the customer's number (from_number) and the exact time it rang (timestamp). The
// journal and the call store nothing else from the payload (no agent name, e-mail, raw fields).
//
// Security, either of:
//   - the secret token of /admin/keyyo in the URL (?token=…) or header x-ringover-token;
//   - the Ringover signature (header X-Ringover-Webhook-Signature, JWT HS512) checked with the
//     webhook key of the Ringover dashboard, set as RINGOVER_WEBHOOK_SECRET in Vercel.
// Otherwise 401 and nothing is written. The on/off switch of /admin/keyyo applies.
//
// FILTER: only INBOUND calls to one of OUR advisers go through:
//   - data.direction = inbound (outbound, internal, missing direction: dropped, not journaled);
//   - and the number called is the number of an active adviser (User.phoneNumber) — the case of
//     a Keyyo standard forwarding to the adviser's Ringover number, where Ringover usually says
//     nothing of the forward — or the call comes from a Keyyo standard line as read from the
//     payload (keyyoStandardOrigin: a redirection field naming a standard line, or the number
//     called being one).
//   An inbound call matching neither is dropped AND journaled with its reason, so a missing
//   adviser number shows up on /admin/keyyo instead of calls silently disappearing.
// The adviser's team (or the standard line's) gives the agency (CPA / ALM) and the CRM link.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/phone";
import { entityOfTeamName } from "@/lib/entity";
import { loadStandardLines } from "@/lib/keyyoStandard";
import { applyKeyyoNotification, type ApplyResult } from "@/lib/keyyoCalls";
import { keyyoStandardOrigin, parseRingoverPayload, ringoverSignatureValid, type RingoverEndpoint } from "@/lib/ringoverWebhook";
import {
  loadKeyyoWebhookSettings, loadRingoverUserMap, recordKeyyoEvent, saveRingoverUser, tokenMatches,
} from "@/lib/keyyoStore";

/** Active advisers by their number (national form): the numbers a Ringover call may ring. */
async function loadAdviserPhones() {
  const users = await prisma.user.findMany({
    where: { role: { in: ["CONSEILLER", "SUPERVISEUR"] }, isActive: true, phoneNumber: { not: "" } },
    select: { id: true, phoneNumber: true, teamId: true, team: { select: { nom: true } } },
  });
  const out = new Map<string, typeof users>();
  for (const u of users) {
    const p = normalizePhone(u.phoneNumber);
    if (p) out.set(p, [...(out.get(p) ?? []), u]);
  }
  return out;
}

async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = Object.fromEntries(req.nextUrl.searchParams.entries());
  if (req.method !== "POST") return out;
  try {
    const raw = await req.text();
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("json") || /^\s*[{[]/.test(raw)) {
      const body = JSON.parse(raw);
      if (body && typeof body === "object" && !Array.isArray(body)) Object.assign(out, body);
    } else {
      for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
    }
  } catch {
    // Unreadable body: the query string alone is used.
  }
  return out;
}

export async function handleRingoverWebhook(req: NextRequest, endpoint: RingoverEndpoint): Promise<NextResponse> {
  const body = await readBody(req);
  const settings = await loadKeyyoWebhookSettings().catch(() => ({ token: null, enabled: false }));
  const token = req.headers.get("x-ringover-token") ?? (typeof body.token === "string" ? body.token : null);
  const signed = ringoverSignatureValid(req.headers.get("x-ringover-webhook-signature"), (process.env.RINGOVER_WEBHOOK_SECRET ?? "").trim() || null);
  if (!signed && !tokenMatches(token, settings.token)) {
    console.warn(`[ringover] ${endpoint} refusé : jeton ou signature absent ou invalide`);
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  delete body.token;

  const n = parseRingoverPayload(body, endpoint);
  const resource = typeof body.resource === "string" ? body.resource.toLowerCase() : "call";

  // Inbound calls only. Everything else is dropped here, before anything is written.
  const dropped =
    resource !== "call" ? `ressource « ${resource} »`
      : n.internal ? "appel interne"
        : !n.inbound ? (n.rawDirection ? `appel ${n.rawDirection === "out" || n.rawDirection === "outbound" ? "sortant" : `« ${n.rawDirection} »`}` : "direction absente")
          : null;
  if (dropped) {
    console.log(`[ringover] ${endpoint} ${n.rawType} ${n.callRef ?? "-"} : ${dropped}, ignoré (seuls les appels entrants sont traités)`);
    return NextResponse.json({ ok: true, ignored: true, outcome: `${dropped} : ignoré (seuls les appels entrants sont traités)` });
  }

  // …to one of our advisers' numbers, or from the Keyyo standard (read from the payload).
  const [standard, adviserPhones] = await Promise.all([loadStandardLines(), loadAdviserPhones()]);
  const origin = keyyoStandardOrigin(n, new Set(standard.keys()));
  const byNumber = n.called ? adviserPhones.get(n.called) ?? [] : [];
  const ringTime = n.eventAt ?? n.startedAt;
  // The three fields kept, in the journal as in the logs.
  const kept = {
    endpoint, event: n.rawType, call_id: n.callRef?.replace(/^ringover:/, "") ?? null,
    numero_conseiller: n.called || null, numero_client: n.customer || null,
    heure: ringTime ? ringTime.toISOString().replace("T", " ").slice(0, 19) : null,
  };
  if (!origin && !byNumber.length) {
    const outcome = `numéro appelé ${n.called || "(absent)"} : ni le numéro d'un conseiller actif, ni une ligne du standard Keyyo — ignoré`;
    console.log(`[ringover] ${endpoint} ${n.rawType} ${n.callRef ?? "-"} : ${outcome}`);
    await recordKeyyoEvent({
      type: `ringover:${n.rawType}`, callRef: n.callRef, customer: n.customer, called: n.called,
      adviserId: null, adviserName: null, callId: null, outcome, params: kept,
    });
    return NextResponse.json({ ok: true, ignored: true, outcome });
  }

  // The adviser of the number called, when it is one person's (two accounts on one number: the
  // one of the standard line's team, else left to the usual matching).
  const standardLine = origin ? standard.get(origin.line) ?? null : null;
  const owner = byNumber.length === 1 ? byNumber[0]
    : byNumber.find((u) => standardLine?.teamId && u.teamId === standardLine.teamId) ?? null;
  // The standard line the call is filed on (the "Ligne" column, the CRM link): the one it came
  // from, else the one of the adviser's team.
  const line = standardLine ?? (owner?.teamId ? [...standard.values()].find((l) => l.teamId === owner.teamId) ?? null : null);
  if (line) n.lineCandidates = [line.numero, ...n.lineCandidates.filter((x) => x !== line.numero)];
  n.preferTeamId = line?.teamId ?? owner?.teamId ?? null;
  n.preferAgency = line?.agency ?? entityOfTeamName(owner?.team?.nom) ?? null;
  // Only the route is kept with the call: no agent name or e-mail.
  n.trace = { standardLine: line?.numero ?? null, standardLabel: line?.label ?? null, agency: n.preferAgency, team: line?.teamName ?? owner?.team?.nom ?? null, ringoverNumber: n.called || null };
  // The ring time is the call's time.
  if (n.type === "ringing" && n.eventAt) n.startedAt = n.eventAt;
  // To the CRM on the first ring only; answer and hang-up just update the status.
  n.crmPush = n.type === "ringing" ? "on-ring" : "never";

  // The customer: from_number, unless that is one of our own numbers (the standard presenting its
  // line when forwarding) — then the original caller of another field.
  const ours = (x: string) => standard.has(x) || adviserPhones.has(x);
  if (n.from && ours(n.from)) {
    n.customer = n.customerAlternates.find((x) => !ours(x)) ?? "";
    kept.numero_client = n.customer || null;
  }

  let result: ApplyResult = { outcome: "", callId: null, adviserId: null, adviserName: null };
  if (!settings.enabled) {
    result.outcome = "notifications désactivées sur /admin/keyyo : reçu, aucun appel créé";
  } else {
    try {
      if (owner) {
        // The number called names the adviser: that is the adviser.
        n.adviserHint = { userId: owner.id };
        result = await applyRingover(n);
      } else {
        // Otherwise (a standard line called, or a number shared by two accounts) the Ringover user
        // named in the payload finds the adviser; it is used for that only, never stored.
        const users = await loadRingoverUserMap();
        const userKey = n.ringoverUserId && n.preferAgency ? `${n.ringoverUserId}@${n.preferAgency}` : null;
        const linked = (userKey && users.get(userKey)) || (n.ringoverUserId && users.get(n.ringoverUserId)) || null;
        if (linked) n.adviserHint = { ...n.adviserHint, userId: linked };
        result = await applyRingover(n);
        if (n.ringoverUserId && result.adviserId && (result.matchedBy === "email" || result.matchedBy === "nom" || result.matchedBy === "id")) {
          // Remembered per agency: one Ringover user may have an AssurPilot account in CPA and in ALM.
          const key = userKey ?? n.ringoverUserId;
          if (users.get(key) !== result.adviserId) await saveRingoverUser(key, result.adviserId);
        }
      }
    } catch (error) {
      result.outcome = `erreur : ${error instanceof Error ? error.message : String(error)}`.slice(0, 300);
      console.error("[ringover] événement non traité:", result.outcome);
    }
  }
  await recordKeyyoEvent({
    type: `ringover:${n.rawType}`, callRef: n.callRef, customer: n.customer, called: n.called,
    standardLine: line?.numero ?? null, standardLabel: line?.label ?? null, agency: n.preferAgency,
    adviserId: result.adviserId, adviserName: result.adviserName, callId: result.callId, outcome: result.outcome,
    params: { ...kept, conseiller: result.adviserName },
  });
  console.log(`[ringover] ${endpoint} ${n.rawType} entrant ${n.callRef ?? "-"} conseiller=${n.called || "-"} client=${n.customer || "(masqué)"} heure=${kept.heure ?? "-"} -> ${result.adviserName ?? "-"} : ${result.outcome}`);
  return NextResponse.json({ ok: true, outcome: result.outcome, callId: result.callId });
}

/**
 * Applies one Ringover event. A hang-up of an answered call whose "answered" never came (lost, or
 * that webhook not set) is applied as an answer first, so the call is « Répondu », not « Manqué ».
 */
async function applyRingover(n: ReturnType<typeof parseRingoverPayload>): Promise<ApplyResult> {
  if (n.type === "ended" && n.answeredBeforeEnd) {
    await applyKeyyoNotification({ ...n, type: "answered", rawType: `${n.rawType} (décroché)`, eventAt: n.answeredBeforeEnd, durationSeconds: null });
  }
  return applyKeyyoNotification(n);
}
