// src/lib/keyyoStore.ts
//
// Storage for the Keyyo "Notification d'appels" webhook:
//   - its secret token and on/off switch, as rows of the settings table azzur_routes
//     ("setting:keyyoWebhookToken", "setting:keyyoWebhookEnabled") — no schema change;
//   - the journal of notifications received (table keyyo_events, created on first use, no
//     existing table touched): what Keyyo sent, which adviser and call it gave, so the mapping
//     can be checked against real traffic. The token is never stored in it.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseRingingTraceSettings, type RingoverTraceSettings } from "@/lib/ringoverWebhook";

const TOKEN_KEY = "setting:keyyoWebhookToken";
const ENABLED_KEY = "setting:keyyoWebhookEnabled";
const RINGOVER_TRACE_KEY = "setting:ringoverRingingTrace";

export type KeyyoWebhookSettings = { token: string | null; enabled: boolean; ringoverTrace: RingoverTraceSettings | null };

function effectiveRingoverTrace(stored: string | null): RingoverTraceSettings | null {
  if (stored === null) {
    return parseRingingTraceSettings(process.env.RINGOVER_RINGING_TRACE_TO ?? "", process.env.RINGOVER_RINGING_TRACE_UNTIL ?? "");
  }
  try {
    const saved = JSON.parse(stored) as { destinations?: unknown; until?: unknown } | null;
    if (typeof saved?.destinations !== "string" || typeof saved.until !== "string") return null;
    return parseRingingTraceSettings(saved.destinations, saved.until);
  } catch {
    return null;
  }
}

export async function loadKeyyoWebhookSettings(): Promise<KeyyoWebhookSettings> {
  const rows = await prisma.azzurRoute.findMany({ where: { key: { in: [TOKEN_KEY, ENABLED_KEY, RINGOVER_TRACE_KEY] } } });
  const get = (k: string) => rows.find((r) => r.key === k)?.url ?? null;
  // KEYYO_WEBHOOK_TOKEN, when set in the environment, wins over the stored one.
  const envToken = (process.env.KEYYO_WEBHOOK_TOKEN ?? "").trim();
  return { token: envToken || get(TOKEN_KEY), enabled: get(ENABLED_KEY) === "true", ringoverTrace: effectiveRingoverTrace(get(RINGOVER_TRACE_KEY)) };
}

async function saveSetting(key: string, url: string, by: string | null) {
  await prisma.azzurRoute.upsert({ where: { key }, create: { key, url, updatedById: by }, update: { url, updatedById: by } });
}

/** A new random token (the previous URL stops working at once). */
export async function regenerateKeyyoToken(by: string | null): Promise<string> {
  const token = randomBytes(24).toString("base64url");
  await saveSetting(TOKEN_KEY, token, by);
  return token;
}

export async function setKeyyoWebhookEnabled(enabled: boolean, by: string | null): Promise<void> {
  await saveSetting(ENABLED_KEY, enabled ? "true" : "false", by);
}

export async function setRingoverTrace(settings: RingoverTraceSettings | null, by: string): Promise<void> {
  // An explicit stop overrides the environment defaults, as does an expired saved window.
  const stored = settings ? { destinations: settings.destinations.join(","), until: settings.until } : null;
  await saveSetting(RINGOVER_TRACE_KEY, JSON.stringify(stored), by);
}

/** Constant-time comparison, so the token cannot be guessed from response times. */
export function tokenMatches(given: string | null | undefined, expected: string | null | undefined): boolean {
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

// ── Journal ─────────────────────────────────────────────────────────────────────────
export const KEYYO_EVENTS_SQL = `CREATE TABLE IF NOT EXISTS public.keyyo_events (
  "id" BIGSERIAL PRIMARY KEY,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "type" TEXT NOT NULL DEFAULT '',
  "callRef" TEXT,
  "customer" TEXT NOT NULL DEFAULT '',
  "adviserId" TEXT,
  "adviserName" TEXT,
  "callId" TEXT,
  "outcome" TEXT NOT NULL DEFAULT '',
  "params" TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS "keyyo_events_receivedAt_idx" ON public.keyyo_events ("receivedAt");
ALTER TABLE public.keyyo_events ADD COLUMN IF NOT EXISTS "called" TEXT NOT NULL DEFAULT '';
ALTER TABLE public.keyyo_events ADD COLUMN IF NOT EXISTS "standardLine" TEXT NOT NULL DEFAULT '';
ALTER TABLE public.keyyo_events ADD COLUMN IF NOT EXISTS "standardLabel" TEXT NOT NULL DEFAULT '';
ALTER TABLE public.keyyo_events ADD COLUMN IF NOT EXISTS "agency" TEXT NOT NULL DEFAULT '';
ALTER TABLE public.keyyo_events ADD COLUMN IF NOT EXISTS "agent" TEXT NOT NULL DEFAULT '';
ALTER TABLE public.keyyo_events ENABLE ROW LEVEL SECURITY;`;

let ensured = false;
async function ensureTable(): Promise<void> {
  if (ensured) return;
  for (const statement of KEYYO_EVENTS_SQL.split(/;\s*\n?/).map((x) => x.trim()).filter(Boolean)) {
    await prisma.$executeRawUnsafe(statement);
  }
  ensured = true;
}

export type KeyyoEventRow = {
  id: string;
  receivedAt: string;
  type: string;
  callRef: string | null;
  customer: string;
  /** Number called (the line / Ringover number). */
  called: string;
  /** Ringover: the Keyyo standard line the call came from (number, label, agency CPA / ALM). */
  standardLine: string;
  standardLabel: string;
  agency: string;
  /** Ringover: the agent as Ringover named them (who picked up), before matching to an adviser. */
  agent: string;
  adviserName: string | null;
  callId: string | null;
  outcome: string;
  params: string;
};

/** Journals one notification. Never throws: the call itself is what matters. */
export async function recordKeyyoEvent(e: {
  type: string; callRef: string | null; customer: string; called?: string;
  standardLine?: string | null; standardLabel?: string | null; agency?: string | null; agent?: string | null; adviserId: string | null; adviserName: string | null;
  callId: string | null; outcome: string; params: Record<string, unknown>;
}): Promise<void> {
  try {
    await ensureTable();
    // The token is a secret: never journaled.
    const params = Object.fromEntries(Object.entries(e.params).filter(([k]) => !/^(token|key|secret)$/i.test(k)));
    await prisma.$executeRaw`INSERT INTO public.keyyo_events ("type", "callRef", "customer", "called", "standardLine", "standardLabel", "agency", "agent", "adviserId", "adviserName", "callId", "outcome", "params")
      VALUES (${e.type}, ${e.callRef}, ${e.customer}, ${e.called ?? ""}, ${e.standardLine ?? ""}, ${e.standardLabel ?? ""}, ${e.agency ?? ""}, ${(e.agent ?? "").slice(0, 200)}, ${e.adviserId}, ${e.adviserName}, ${e.callId}, ${e.outcome.slice(0, 500)}, ${JSON.stringify(params).slice(0, 2000)})`;
  } catch (error) {
    console.error("[keyyo] journal non écrit:", error instanceof Error ? error.message : error);
  }
}

export async function loadKeyyoEvents(limit = 100): Promise<KeyyoEventRow[]> {
  try {
    await ensureTable();
    const rows = await prisma.$queryRaw<Array<Omit<KeyyoEventRow, "id" | "receivedAt"> & { id: bigint; receivedAt: Date }>>(
      Prisma.sql`SELECT "id", "receivedAt", "type", "callRef", "customer", "called", "standardLine", "standardLabel", "agency", "agent", "adviserName", "callId", "outcome", "params"
        FROM public.keyyo_events ORDER BY "receivedAt" DESC, "id" DESC LIMIT ${Math.min(Math.max(limit, 1), 500)}`
    );
    return rows.map((r) => ({ ...r, id: String(r.id), receivedAt: r.receivedAt.toISOString() }));
  } catch (error) {
    console.error("[keyyo] journal illisible:", error instanceof Error ? error.message : error);
    return [];
  }
}

// ── Ringover users ──────────────────────────────────────────────────────────────────
// Ringover names the agent by ITS user id (and email / name). Once an adviser has been found by
// email or name, the link is remembered (azzur_routes "ringover:user:<ringover id>" -> AssurPilot
// user id), so a later event carrying only the id (a "missed") finds the adviser too.
const RINGOVER_USER_PREFIX = "ringover:user:";

export async function loadRingoverUserMap(): Promise<Map<string, string>> {
  try {
    const rows = await prisma.azzurRoute.findMany({ where: { key: { startsWith: RINGOVER_USER_PREFIX } }, select: { key: true, url: true } });
    return new Map(rows.map((r) => [r.key.slice(RINGOVER_USER_PREFIX.length), r.url] as const));
  } catch {
    return new Map();
  }
}

export async function saveRingoverUser(ringoverUserId: string, userId: string): Promise<void> {
  try {
    await saveSetting(`${RINGOVER_USER_PREFIX}${ringoverUserId}`, userId, null);
  } catch (error) {
    console.error("[ringover] lien utilisateur non enregistré:", error instanceof Error ? error.message : error);
  }
}
