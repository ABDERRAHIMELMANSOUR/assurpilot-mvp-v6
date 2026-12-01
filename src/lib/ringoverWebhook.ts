// src/lib/ringoverWebhook.ts
//
// Ringover webhooks ("Appels décrochés", "Appels raccrochés"…): calls that reach the advisers
// through Ringover (e.g. Google Ads numbers forwarded Keyyo -> Ringover). Pure parsing here — no
// database, no request — src/lib/ringoverEndpoint.ts applies it with the same call logic as the
// Keyyo notifications (src/lib/keyyoCalls.ts).
//
// Ringover POSTs JSON (format of github.com/ringover/ringover-webhooks, developer.ringover.com):
//   { "resource": "call", "event": "ringing" | "answered" | "hangup" | "missed",
//     "timestamp": 1554823493.76,                       // epoch seconds
//     "data": { "id", "call_id", "channel_id", "direction": "inbound" | "outbound",
//               "from_number": "33601020304",           // the customer on an inbound call
//               "to_number":   "33101020304",           // the Ringover number called
//               "start_time", "hangup_time", "duration_in_seconds",
//               "is_internal", "is_anonymous", "is_ivr", "ivr_data": { "number", … },
//               "user_id", "user": { "user_id", "firstname", "lastname", "email" } },
//     "attempt": 1 }
// and signs each request: header X-Ringover-Webhook-Signature = a JWT (HS512) made with the
// webhook key shown in the Ringover dashboard.
//
// Flat payloads (a relay such as n8n) are accepted too, with the names of the specification:
// from_number / caller, to_number / callee, user_name / user_id / user_email, duration,
// call_id / session_id, event / type, direction.
//
// ONLY INBOUND CALLS are kept: "direction" must say inbound (inbound / in / incoming / entrant).
// Outbound, internal (is_internal) and calls whose direction is missing or unknown are ignored.
//
// A ringing event must also identify a line of the Keyyo standard (keyyoStandardOrigin):
//   1. a redirection / transfer field naming a Keyyo standard line: redirected_from,
//      redirecting_number, forwarded_from, diverted_from, transferred_from,
//      original_called_number… — at the top, in "data" or in "metadata";
//   2. otherwise (direct forward) the number called (to_number / callee, or the IVR number) being
//      itself a Keyyo standard line.
// That line gives the agency (CPA / ALM) and the space (Santé / Auto). A direct call to Ringover,
// or one redirected from any other number, is ignored.
//
// The customer is from_number / caller. If that is one of our own numbers (the standard showing
// its line when forwarding), the original caller is looked for in original_from_number,
// original_caller, customer_number… (customerAlternates).
import { createHmac, timingSafeEqual } from "node:crypto";
import { normalizePhone } from "@/lib/phone";
import { eventType, parisWallClock, type KeyyoEventType, type KeyyoNotification } from "@/lib/keyyoWebhook";

export type RingoverEndpoint = "ringing" | "answered" | "ended";

export type RingoverNotification = KeyyoNotification & {
  /** Ringover's user id of the agent, to remember which AssurPilot adviser it is. */
  ringoverUserId: string | null;
  /** Internal call between Ringover users: not a lead. */
  internal: boolean;
  /** Ringover said "inbound": the only calls processed. */
  inbound: boolean;
  /** The direction as received ("" when absent), for the reason of an ignored event. */
  rawDirection: string;
  /** Number called (to_number / callee): the Ringover line, national form. */
  called: string;
  /** Numbers the call was redirected / transferred from, as the payload gives them. */
  redirectedFrom: string[];
  /** Ringover IVR number the call went through, if any. */
  ivrNumber: string;
  /** The caller as received (from_number / caller), national form, even when it is our own line. */
  from: string;
  /** Other fields that may hold the original caller when from_number is our own line. */
  customerAlternates: string[];
  /** On a hangup: the call WAS answered (it has an agent), though no "answered" came first. */
  answeredBeforeEnd: Date | null;
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);

function text(...values: unknown[]): string {
  for (const v of values) {
    if (v === null || v === undefined) continue;
    const s = String(v).trim();
    if (s && s !== "0" && s.toLowerCase() !== "null" && s.toLowerCase() !== "undefined") return s;
  }
  return "";
}

function num(...values: unknown[]): number | null {
  for (const v of values) {
    if (v === null || v === undefined || v === "") continue;
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

// Field names under which a redirection / transfer origin may come (compared without case or
// separators). A value may be a number, or an object holding it (from / number / from_number…).
const REDIRECT_KEYS = [
  "redirected_from", "redirect_from", "redirected_by", "redirecting", "redirecting_number",
  "forwarded_from", "forward_from", "forwarded_by", "forwarding_number", "diverted_from",
  "diversion_number", "transferred_from", "transfer_from", "transferred_by",
  "original_called_number", "original_to_number", "original_callee",
  "keyyo_line", "keyyo_number", "ligne_keyyo",
].map((k) => k.replace(/[^a-z0-9]/g, ""));
const REDIRECT_CONTAINERS = ["redirect", "redirection", "diversion", "transfer"];
const ORIGIN_NUMBER_KEYS = ["from", "number", "from_number", "numero", "phone", "line", "original"];
const NESTED_NUMBER_KEYS = ["from", "number", "from_number", "numero", "phone", "line", "to_number", "original"];
const CUSTOMER_KEYS = [
  "original_from_number", "original_from", "original_caller", "original_caller_number", "original_caller_id",
  "customer_number", "customer", "client_number", "numero_client", "caller_number", "calling_number", "cli",
].map((k) => k.replace(/[^a-z0-9]/g, ""));

function numbersUnder(keys: string[], sources: Obj[], numberKeys = NESTED_NUMBER_KEYS): string[] {
  const found: string[] = [];
  const add = (v: unknown) => {
    if (typeof v === "string" || typeof v === "number") {
      const digits = String(v).replace(/\D/g, "");
      if (digits.length >= 9) found.push(normalizePhone(String(v)));
    } else if (isObj(v)) {
      for (const k of numberKeys) if (k in v) add(v[k]);
    } else if (Array.isArray(v)) {
      v.forEach(add);
    }
  };
  for (const src of sources) {
    for (const [k, v] of Object.entries(src)) {
      if (keys.includes(k.toLowerCase().replace(/[^a-z0-9]/g, ""))) add(v);
    }
  }
  return [...new Set(found.filter(Boolean))];
}

function redirectNumbers(...sources: Obj[]): string[] {
  const containers = sources.flatMap((src) => REDIRECT_CONTAINERS.map((key) => src[key]).filter(isObj));
  return numbersUnder(REDIRECT_KEYS, sources, ORIGIN_NUMBER_KEYS)
    .concat(numbersUnder(["from", "fromnumber", ...REDIRECT_KEYS], containers, ORIGIN_NUMBER_KEYS));
}

const TRACE_WRAPPERS = new Set(["data", "metadata", "meta", "customdata", "tags", "headers", "sipheaders"]);
const TRACE_PHONE_KEYS = new Set([
  ...REDIRECT_KEYS, "tonumber", "callee", "to", "callednumber", "originaldestination", "originaldestinationnumber",
  "destination", "destinationnumber", "dialednumber", "originaldialednumber", "diversion", "historyinfo",
  "pcalledpartyid", "calledpartyid",
]);
const TRACE_NESTED_PHONE_KEYS = new Set(["number", "from", "fromnumber", "original", "phone", "line"]);
const TRACE_ID_KEYS = new Set(["channelid", "ivrid", "scenarioid", "groupid", "routeid", "routingid", "lineid", "trunkid"]);
const TRACE_LABEL_KEYS = new Set(["ivrname", "scenarioname"]);
const ROUTING_KEY = /redirect|forward|divers|historyinfo|(^|x)ivr|svi|rout(e|ing)|line|called|callee|dialed|destination|transfer|trunk|scenario|group/;
const PRIVATE_KEY = /token|secret|auth|password|signature|email|recording|contact|cookie|apikey/;

function tracePhone(raw: string, visibleNumbers: ReadonlySet<string>): string | undefined {
  const matches = /^\+?[\d(). \t-]+$/.test(raw)
    ? [raw] : Array.from(raw.matchAll(/(?:sips?|tel):(\+?[\d().-]+)(?=[@;>,\s]|$)/gi), (m) => m[1]);
  const numbers = [...new Set(matches.map(normalizePhone).filter((n) => /^\d{9,15}$/.test(n)))];
  // Store full numbers only for the four known standards and the test destination.
  return numbers.slice(0, 3).map((n) => visibleNumbers.has(n) ? n : "…" + n.slice(-4)).join(" / ") || undefined;
}

function traceValue(key: string, value: unknown, nested: boolean, visibleNumbers: ReadonlySet<string>, fingerprintKey: string | null): string | boolean | undefined {
  if (key === "isivr" && typeof value === "boolean") return value;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  if (typeof value === "number" && !Number.isSafeInteger(value)) return undefined;
  const raw = String(value).trim().slice(0, 512);
  if (key === "isivr" && /^(true|false|[01])$/i.test(raw)) return /^(true|1)$/i.test(raw);
  if (TRACE_ID_KEYS.has(key) || (nested && key === "id")) {
    return /^(?:\d{1,24}|[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i.test(raw) ? raw : undefined;
  }
  if (TRACE_LABEL_KEYS.has(key) && fingerprintKey && typeof value === "string" && raw) {
    // Compare provider labels across calls without retaining their free text.
    return "empreinte:" + createHmac("sha256", fingerprintKey)
      .update("ringover:trace-label:" + key + ":" + raw).digest("hex").slice(0, 16);
  }
  if (TRACE_PHONE_KEYS.has(key) || (nested && TRACE_NESTED_PHONE_KEYS.has(key))) return tracePhone(raw, visibleNumbers);
  return undefined;
}

function calledNumber(data: Obj): string {
  return normalizePhone(text(data.to_number, data.callee, data.to, data.called_number));
}

function ringoverData(body: Obj): Obj {
  return isObj(body.data) ? { ...body, ...body.data } : body;
}

function inboundDirection(direction: string): boolean {
  return /^(in|inbound|incoming|entrant)$/i.test(direction);
}

export type RingoverTraceSettings = { destinations: string[]; until: string };

/** Only a finite future window and explicitly listed phone numbers can enable diagnostics. */
export function parseRingingTraceSettings(destinations: string, until: string): RingoverTraceSettings | null {
  const expiry = until.trim();
  const zonedTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/i;
  if (!zonedTime.test(expiry) || !(Date.parse(expiry) > Date.now())) return null;
  const entries = destinations.split(",").map((number) => number.trim()).filter(Boolean);
  if (!entries.length || entries.some((number) => !/^\+?[\d(). \t-]+$/.test(number))) return null;
  const normalized = [...new Set(entries.map(normalizePhone))];
  if (normalized.some((number) => !/^\d{9,15}$/.test(number))) return null;
  return { destinations: normalized, until: expiry };
}

/** Temporary, destination-scoped snapshot of routing evidence from the POST body alone. */
export function withRingingRoutingTrace(
  params: Obj,
  payload: Obj | null,
  standardNumbers: ReadonlySet<string>,
  fingerprintKey: string | null,
  settings: RingoverTraceSettings | null,
): Obj {
  if (!payload || !settings || !(Date.parse(settings.until) > Date.now())) return params;
  const data = ringoverData(payload);
  const event = text(payload.event, data.event, data.type).toLowerCase();
  const target = calledNumber(data);
  if (!settings.destinations.includes(target) || ringoverEventType(event) !== "ringing" || !inboundDirection(text(data.direction, data.call_direction))) {
    return params;
  }

  const values: Record<string, string | boolean> = {};
  const paths: string[] = [];
  const trace = { valeurs: values, chemins: paths, tronquee: true as true | undefined };
  const journal = { ...params, trace_routage_ringover: trace };
  // recordKeyyoEvent truncates at 2,000 characters. Reserve space for all journal fields.
  if (JSON.stringify(journal).length > 2000) return params;
  const visibleNumbers = new Set([...standardNumbers, target]);
  let truncated = false;
  let budgetReached = false;

  function visit(value: unknown, name: string, path: string, nested: boolean, depth: number): void {
    if (budgetReached) return;
    const key = name.replace(/[^a-z0-9]/gi, "").toLowerCase();
    if (PRIVATE_KEY.test(key) || path.length > 96) return;
    const routing = ROUTING_KEY.test(key) || TRACE_PHONE_KEYS.has(key) || TRACE_ID_KEYS.has(key);
    const wrapper = TRACE_WRAPPERS.has(key);
    const eligible = routing || key === "isivr" || (nested && (TRACE_NESTED_PHONE_KEYS.has(key) || key === "id"));

    if (eligible) {
      const scalar = traceValue(key, value, nested, visibleNumbers, fingerprintKey);
      if (scalar === undefined) paths.push(path);
      else values[path] = scalar;
      if (JSON.stringify(journal).length > 2000) {
        if (scalar === undefined) paths.pop();
        else delete values[path];
        budgetReached = true;
        truncated = true;
        return;
      }
    }
    if (!routing && !wrapper) return;
    if (depth === 0) {
      if (isObj(value) || Array.isArray(value)) truncated = true;
      return;
    }
    if (Array.isArray(value)) {
      if (value.length > 3) truncated = true;
      value.slice(0, 3).forEach((item, index) => visit(item, name, path + "[" + index + "]", nested, depth - 1));
    } else if (isObj(value)) {
      scan(value, path + ".", nested || routing, depth - 1);
    }
  }

  function scan(object: Obj, prefix: string, nested: boolean, depth: number): void {
    for (const name of Object.keys(object)) {
      if (budgetReached) break;
      if (/^[a-z][a-z0-9_-]{0,39}$/i.test(name) && !/\d{5}/.test(name)) visit(object[name], name, prefix + name, nested, depth);
    }
  }

  scan(payload, "", false, 4);
  if (!truncated) trace.tronquee = undefined;
  return journal;
}

export type KeyyoOrigin = {
  /** The Keyyo standard line the call came from (national form). */
  line: string;
  via: "redirection" | "numéro appelé" | "SVI";
};

/**
 * Did this Ringover call come from the Keyyo standard, and from which line? Read from the payload
 * only: a redirection field naming a standard line, else the number called being one.
 * `keyyoLines`: the standard's lines (national form). null = not from the standard.
 */
export function keyyoStandardOrigin(
  n: Pick<RingoverNotification, "redirectedFrom" | "called" | "ivrNumber">,
  keyyoLines: Set<string>,
): KeyyoOrigin | null {
  const redirected = n.redirectedFrom.find((x) => keyyoLines.has(x));
  if (redirected) return { line: redirected, via: "redirection" };
  if (keyyoLines.has(n.called)) return { line: n.called, via: "numéro appelé" };
  if (keyyoLines.has(n.ivrNumber)) return { line: n.ivrNumber, via: "SVI" };
  return null;
}

/** Epoch seconds (or ms, or a date text) -> Paris wall-clock, like the rest of the app. */
function when(v: unknown): Date | null {
  if (v === null || v === undefined || v === "" || v === 0 || v === "0") return null;
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v > 1e12 ? v : v * 1000;
    return parisWallClock(new Date(ms));
  }
  const s = String(v).trim();
  if (/^\d{10}(\.\d+)?$/.test(s) || /^\d{13}$/.test(s)) return parisWallClock(s);
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : parisWallClock(s);
}

const RINGOVER_EVENTS: Record<string, KeyyoEventType> = {
  ringing: "ringing", answered: "answered", hangup: "ended", hungup: "ended", ended: "ended", missed: "ended", voicemail: "ended",
};

function ringoverEventType(event: string): KeyyoEventType {
  return RINGOVER_EVENTS[event] ?? (event ? eventType(event) : "unknown");
}

/**
 * Reads one Ringover webhook. `endpoint` is the URL it came on (/ringing, /answered or /ended); the
 * payload's own "event" wins when it names a call event (a "missed" sent to /ended…).
 */
export function parseRingoverPayload(body: Obj, endpoint: RingoverEndpoint): RingoverNotification {
  const data = ringoverData(body);
  const user: Obj = isObj(data.user) ? data.user : {};
  const ivr: Obj = isObj(data.ivr_data) ? data.ivr_data : isObj(data.ivr) ? data.ivr : {};

  const rawEvent = text(body.event, data.event, data.type).toLowerCase();
  const type = ringoverEventType(rawEvent);
  const effective: KeyyoEventType = type === "unknown" ? (endpoint === "ringing" ? "ringing" : endpoint === "answered" ? "answered" : "ended") : type;
  const missed = rawEvent === "missed" || rawEvent === "voicemail";

  const dir = text(data.direction, data.call_direction).toLowerCase();
  const direction = inboundDirection(dir) ? "incoming" : /^(out|outbound|outgoing|sortant)$/.test(dir) ? "outgoing" : "unknown";
  const inbound = direction === "incoming";
  const from = normalizePhone(text(data.from_number, data.caller, data.from, data.caller_number));
  const to = calledNumber(data);
  const anonymous = data.is_anonymous === true || data.is_anonymous === "true";
  // The customer: the caller of an inbound call (nothing else is processed).
  const customer = anonymous || !inbound ? "" : from;

  // The event id identifies a single webhook, whereas call_id links the call's events.
  const callId = text(data.call_id, data.callid, data.session_id);
  const firstname = text(user.firstname, data.user_firstname) || null;
  const lastname = text(user.lastname, data.user_lastname) || null;
  const fullName = text(user.concat_name, user.name, data.user_name, data.agent_name, data.agent) || null;
  const email = text(user.email, data.user_email, data.agent_email) || null;
  const ringoverUserId = text(user.user_id, data.user_id) || null;

  const duration = num(data.duration_in_seconds, data.incall_duration, data.duration);
  const startedAt = when(data.start_time);
  const eventAt =
    effective === "ended" ? when(data.hangup_time ?? data.end_time ?? body.timestamp)
      : effective === "answered" ? when(data.answered_time ?? body.timestamp)
        : when(body.timestamp ?? data.start_time);

  // A hangup naming its agent is the end of an ANSWERED call (Ringover sends "missed" otherwise).
  let answeredBeforeEnd: Date | null = null;
  if (effective === "ended" && !missed && (firstname || lastname || fullName || email || ringoverUserId)) {
    answeredBeforeEnd = when(data.answered_time)
      ?? (eventAt && duration !== null ? new Date(eventAt.getTime() - duration * 1000) : null)
      ?? startedAt ?? eventAt;
  }

  return {
    type: effective,
    rawType: rawEvent || endpoint,
    // Anything not explicitly inbound is treated as outgoing, i.e. ignored by the call logic too.
    direction: inbound ? "incoming" : "outgoing",
    callRef: callId ? `ringover:${callId}` : null,
    sessionId: null,
    isAcd: false,
    customer,
    adviserCandidates: to ? [to] : [],
    lineCandidates: [...new Set([to, normalizePhone(text(ivr.number))].filter(Boolean))],
    startedAt,
    eventAt,
    durationSeconds: effective === "ended" ? (missed ? 0 : duration) : null,
    dref: null,
    drefReplace: null,
    account: to,
    callee: to,
    voicemail: false,
    adviserHint: { email, firstname, lastname, fullName },
    provider: "ringover",
    ringoverUserId,
    internal: data.is_internal === true || data.is_internal === "true" || data.is_internal === 1 || data.is_internal === "1",
    inbound,
    rawDirection: dir,
    called: to,
    redirectedFrom: redirectNumbers(body, data, ...[body.metadata, data.metadata, body.meta, data.meta, data.custom_data, data.tags].filter(isObj)),
    from,
    customerAlternates: numbersUnder(CUSTOMER_KEYS, [body, data, ...[body.metadata, data.metadata, body.meta, data.meta, data.custom_data].filter(isObj)])
      .filter((x) => x !== from),
    ivrNumber: normalizePhone(text(ivr.number)),
    answeredBeforeEnd,
  };
}

/**
 * Checks X-Ringover-Webhook-Signature: a JWT signed HS512 with the webhook key. Constant-time;
 * an expired token ("exp") is refused.
 */
export function ringoverSignatureValid(jwt: string | null | undefined, secret: string | null | undefined, nowMs = Date.now()): boolean {
  if (!jwt || !secret) return false;
  const parts = jwt.trim().split(".");
  if (parts.length !== 3) return false;
  try {
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    if (!header || header.alg !== "HS512") return false;
    const expected = createHmac("sha512", secret).update(`${parts[0]}.${parts[1]}`).digest();
    const given = Buffer.from(parts[2], "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    if (payload && typeof payload.exp === "number" && payload.exp * 1000 < nowMs) return false;
    return true;
  } catch {
    return false;
  }
}
