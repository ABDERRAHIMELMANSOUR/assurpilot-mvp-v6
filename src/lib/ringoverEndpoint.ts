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
// Security, either of:
//   - the secret token of /admin/keyyo in the URL (?token=…) or header x-ringover-token;
//   - the Ringover signature (header X-Ringover-Webhook-Signature, JWT HS512) checked with the
//     webhook key of the Ringover dashboard, set as RINGOVER_WEBHOOK_SECRET in Vercel.
// Otherwise 401 and nothing is written. The on/off switch of /admin/keyyo applies.
//
// Admission of a ringing call:
//   - TEMPORARY (default, until Keyyo gives a signal Ringover passes on): an inbound call whose
//     number called is the number of an active adviser is admitted, like a call from the standard.
//     Its standard line is the one of the adviser's team (else the number called).
//   - STRICT (RINGOVER_STRICT_KEYYO=true in Vercel): only a ringing payload that identifies a
//     Keyyo standard line is admitted — the PR #4 behaviour, back without a code change.
// Status events can update an admitted call by its call_id. The journal records the origin decision.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { LINE_ROUTES, normalizePhone } from "@/lib/phone";
import { entityOfTeamName } from "@/lib/entity";
import { loadStandardLines } from "@/lib/keyyoStandard";
import { applyKeyyoNotification, findAdmittedRingoverCall, type ApplyResult } from "@/lib/keyyoCalls";
import { keyyoStandardOrigin, parseRingoverPayload, ringoverSignatureValid, withRingingRoutingTrace, type RingoverEndpoint } from "@/lib/ringoverWebhook";
import {
  loadKeyyoWebhookSettings, loadRingoverUserMap, recordKeyyoEvent, saveRingoverUser, tokenMatches,
} from "@/lib/keyyoStore";

// Active phone lines are useful for routing, but only these four numbers identify the standard.
const STANDARD_NUMBERS = new Set(LINE_ROUTES.map((line) => line.numero));

/** RINGOVER_STRICT_KEYYO=true: only calls proven to come from the Keyyo standard (PR #4). */
function strictKeyyo(): boolean {
  return /^(1|true|oui|yes|on)$/i.test((process.env.RINGOVER_STRICT_KEYYO ?? "").trim());
}

/** Active advisers by their number (national form), for assignment after admission. */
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

async function readBody(req: NextRequest): Promise<{ body: Record<string, unknown>; payload: Record<string, unknown> | null }> {
  const out: Record<string, unknown> = Object.fromEntries(req.nextUrl.searchParams.entries());
  let payload: Record<string, unknown> | null = null;
  if (req.method !== "POST") return { body: out, payload };
  try {
    const raw = await req.text();
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("json") || /^\s*[{[]/.test(raw)) {
      // Ringover can send call_id as an integer larger than JavaScript's safe range.
      // Match complete JSON strings so text resembling an identifier inside a value is left alone.
      const json = raw.replace(/"(?:[^"\\]|\\.)*"(?:\s*:\s*\d{16,}(?=\s*[,}]))?/g, (token) =>
        token.replace(/^("(?:call_id|callid|session_id)"\s*:\s*)(\d+)$/, '$1"$2"'));
      const body = JSON.parse(json);
      if (body && typeof body === "object" && !Array.isArray(body)) {
        payload = body;
        Object.assign(out, body);
      }
    } else {
      for (const [k, v] of new URLSearchParams(raw)) out[k] = v;
    }
  } catch {
    // Unreadable body: the query string alone is used.
  }
  return { body: out, payload };
}

export async function handleRingoverWebhook(req: NextRequest, endpoint: RingoverEndpoint): Promise<NextResponse> {
  const { body, payload } = await readBody(req);
  const settings = await loadKeyyoWebhookSettings().catch(() => ({ token: null, enabled: false, ringoverTrace: null }));
  const token = req.headers.get("x-ringover-token") ?? (typeof body.token === "string" ? body.token : null);
  const signingSecret = (process.env.RINGOVER_WEBHOOK_SECRET ?? "").trim() || null;
  const signed = ringoverSignatureValid(req.headers.get("x-ringover-webhook-signature"), signingSecret);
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

  const ringing = n.type === "ringing";
  const journalParams = (params: Record<string, unknown>) => endpoint === "ringing" && ringing
    ? withRingingRoutingTrace(params, payload, STANDARD_NUMBERS, signingSecret ?? settings.token, settings.ringoverTrace)
    : params;
  const keyyoOrigin = ringing ? keyyoStandardOrigin(n, STANDARD_NUMBERS) : null;
  const admitted = !ringing && n.callRef ? await findAdmittedRingoverCall(n.callRef, n.eventAt) : null;
  const [standard, adviserPhones] = await Promise.all([loadStandardLines(), loadAdviserPhones()]);
  const byNumber = n.called ? adviserPhones.get(n.called) ?? [] : [];
  // Temporary admission by the adviser's number (see the header), unless strict mode is on.
  let origin: { line: string; via: string } | null = keyyoOrigin;
  if (ringing && !origin && !strictKeyyo() && byNumber.length) {
    const teamLine = [...standard.values()].find((l) => byNumber.some((u) => u.teamId && u.teamId === l.teamId));
    origin = { line: teamLine?.numero ?? n.called, via: "numéro d'un conseiller actif (temporaire)" };
  }
  const standardNumber = origin?.line ?? admitted?.standardLine;
  const ringTime = n.eventAt ?? n.startedAt;
  const kept = {
    endpoint, event: n.rawType, call_id: n.callRef?.replace(/^ringover:/, "") ?? null,
    numero_conseiller: n.called || null, numero_client: n.customer || null,
    heure: ringTime ? ringTime.toISOString().replace("T", " ").slice(0, 19) : null,
    origine_keyyo: origin?.via ?? (admitted ? "sonnerie confirmée" : null),
    numero_renvoi_present: n.redirectedFrom.length > 0,
    numero_svi_present: !!n.ivrNumber,
  };
  if (!n.callRef || !standardNumber) {
    const reason = !n.callRef ? "identifiant d’appel Ringover absent"
      : ringing ? (strictKeyyo() ? "origine standard Keyyo non confirmée" : `numéro appelé ${n.called || "(absent)"} : ni une ligne du standard Keyyo, ni le numéro d'un conseiller actif`)
        : "aucune sonnerie du standard Keyyo admise";
    const outcome = reason + " : ignoré";
    console.log(`[ringover] ${endpoint} ${n.rawType} ${n.callRef ?? "-"} : ${outcome}`);
    await recordKeyyoEvent({
      type: `ringover:${n.rawType}`, callRef: n.callRef, customer: n.customer, called: n.called,
      adviserId: null, adviserName: null, callId: null, outcome, params: journalParams(kept),
    });
    return NextResponse.json({ ok: true, ignored: true, outcome });
  }

  // The adviser of the number called, when it is one person's (two accounts on one number: the
  // one of the standard line's team, else left to the usual matching).
  const line = standard.get(standardNumber);
  const owner = byNumber.length === 1 ? byNumber[0]
    : byNumber.find((u) => line?.teamId && u.teamId === line.teamId) ?? null;
  n.lineCandidates = [standardNumber, ...n.lineCandidates.filter((x) => x !== standardNumber)];
  n.preferTeamId = line?.teamId ?? owner?.teamId ?? null;
  n.preferAgency = line?.agency ?? entityOfTeamName(owner?.team?.nom) ?? null;
  // Only the route is kept with the call: no agent name or e-mail.
  n.trace = {
    standardLine: standardNumber,
    standardLabel: line?.label ?? null,
    agency: n.preferAgency,
    team: line?.teamName ?? owner?.team?.nom ?? null,
    ringoverNumber: n.called || null,
    keyyoOrigin: origin?.via,
  };
  // The ring time is the call's time.
  if (ringing && n.eventAt) n.startedAt = n.eventAt;
  // To the CRM on the first ring only; answer and hang-up just update the status.
  n.crmPush = ringing ? "on-ring" : "never";

  // The customer: from_number, unless that is one of our own numbers (the standard presenting its
  // line when forwarding) — then the original caller of another field.
  const ours = (x: string) => standard.has(x) || adviserPhones.has(x);
  if (admitted) {
    n.customer = admitted.callerNumber;
  } else if (n.from && ours(n.from)) {
    n.customer = n.customerAlternates.find((x) => !ours(x)) ?? "";
  }
  kept.numero_client = n.customer || null;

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
    standardLine: standardNumber, standardLabel: line?.label ?? null, agency: n.preferAgency,
    adviserId: result.adviserId, adviserName: result.adviserName, callId: result.callId, outcome: result.outcome,
    params: journalParams({ ...kept, conseiller: result.adviserName }),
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
