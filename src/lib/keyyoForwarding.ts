import type { Prisma } from "@prisma/client";
import type { KeyyoNotification } from "@/lib/keyyoWebhook";
import { normalizePhone, routeForNumber } from "@/lib/phone";
import { prisma } from "@/lib/prisma";

const MATCH_WINDOW_MS = 2_000;
const MAX_AGE_MS = 30_000;

function forwardingNumber(value: string): string {
  if (!/^\+?[\d(). \t-]+$/.test(value)) return "";
  const number = normalizePhone(value.replace(/^00/, ""));
  return /^\d{9,15}$/.test(number) ? number : "";
}

function forwardedLeg(n: KeyyoNotification) {
  const cti = n.keyyoCti;
  if (!cti || n.provider) return null;
  const account = forwardingNumber(cti.account);
  const standard = forwardingNumber(cti.redirecting);
  const customer = forwardingNumber(cti.caller);
  const destination = forwardingNumber(cti.callee);
  if (!account || !routeForNumber(standard) || !customer || !destination) return null;
  if (customer === account || destination === account || destination === customer) return null;
  if (routeForNumber(customer) || routeForNumber(destination)) return null;
  return { customer, destination, standard };
}

/** A Keyyo CTI callback for the external leg, independent of its event type. */
export function isKeyyoForwardedLeg(n: KeyyoNotification): boolean {
  return forwardedLeg(n) !== null;
}

let tableReady: Promise<void> | undefined;

function ensureTable(): Promise<void> {
  tableReady ??= prisma.$transaction(async (tx) => {
    // Vercel instances may first use the table concurrently.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('keyyo-forwarding-schema'), 0)`;
    await tx.$executeRaw`
      CREATE TABLE IF NOT EXISTS public.keyyo_forwarding (
        proof_ref TEXT NOT NULL,
        customer TEXT NOT NULL,
        destination TEXT NOT NULL,
        standard TEXT NOT NULL,
        occurred_at TIMESTAMPTZ(3) NOT NULL,
        ringover_ref TEXT UNIQUE,
        PRIMARY KEY (proof_ref, customer, destination)
      )`;
    await tx.$executeRaw`
      CREATE INDEX IF NOT EXISTS keyyo_forwarding_pair_idx
      ON public.keyyo_forwarding (customer, destination, occurred_at)`;
    await tx.$executeRaw`
      CREATE INDEX IF NOT EXISTS keyyo_forwarding_expiry_idx
      ON public.keyyo_forwarding (occurred_at)`;
    await tx.$executeRaw`ALTER TABLE public.keyyo_forwarding ENABLE ROW LEVEL SECURITY`;
  }).catch((error: unknown) => {
    tableReady = undefined;
    throw error;
  });
  return tableReady;
}

async function lockPair(tx: Prisma.TransactionClient, customer: string, destination: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('keyyo-forwarding-pair'), hashtext(${`${customer}:${destination}`}))`;
}

function recentTimestamp(value: Date, now: number): boolean {
  const age = now - value.getTime();
  return age >= -MATCH_WINDOW_MS && age <= MAX_AGE_MS;
}

/** Records a fresh SETUP from the authenticated Keyyo endpoint. Retries keep the first proof. */
export async function recordKeyyoForwarding(n: KeyyoNotification): Promise<boolean> {
  const leg = forwardedLeg(n);
  const cti = n.keyyoCti;
  const now = Date.now();
  if (!leg || cti?.type !== "SETUP" || !cti.reference || cti.reference.length > 80
      || !cti.occurredAt || !recentTimestamp(cti.occurredAt, now)) return false;

  const { customer, destination, standard } = leg;
  const { occurredAt, reference } = cti;
  await ensureTable();
  // Prune outside the pair transaction so expiration can't hold a row lock while waiting for that pair.
  await prisma.$executeRaw`DELETE FROM public.keyyo_forwarding WHERE occurred_at < ${new Date(now - MAX_AGE_MS)}`;
  await prisma.$transaction(async (tx) => {
    await lockPair(tx, customer, destination);
    await tx.$executeRaw`
      INSERT INTO public.keyyo_forwarding (proof_ref, customer, destination, standard, occurred_at)
      VALUES (${reference}, ${customer}, ${destination}, ${standard}, ${occurredAt})
      ON CONFLICT (proof_ref, customer, destination) DO NOTHING`;
  });
  return true;
}

/** Claims the one matching Keyyo proof, or reuses a claim by the same Ringover call. */
export async function findKeyyoForwarding(input: {
  customer: string; destination: string; callRef: string; occurredAt: Date;
}): Promise<string | null> {
  const customer = forwardingNumber(input.customer);
  const destination = forwardingNumber(input.destination);
  const { callRef, occurredAt } = input;
  const now = Date.now();
  if (!customer || !destination || !callRef || !recentTimestamp(occurredAt, now)) return null;
  const earliest = new Date(Math.max(now - MAX_AGE_MS, occurredAt.getTime() - MATCH_WINDOW_MS));
  const latest = new Date(occurredAt.getTime() + MATCH_WINDOW_MS);

  await ensureTable();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('keyyo-forwarding-call'), hashtext(${callRef}))`;
    await lockPair(tx, customer, destination);
    const rows = await tx.$queryRaw<Array<{ proof_ref: string; standard: string; ringover_ref: string | null }>>`
      SELECT proof_ref, standard, ringover_ref FROM public.keyyo_forwarding
      WHERE customer = ${customer} AND destination = ${destination}
        AND occurred_at BETWEEN ${earliest} AND ${latest}
      LIMIT 2`;
    if (rows.length !== 1) return null;
    const [proof] = rows;
    if (proof.ringover_ref) return proof.ringover_ref === callRef ? proof.standard : null;

    const claimed = await tx.$executeRaw`
      UPDATE public.keyyo_forwarding SET ringover_ref = ${callRef}
      WHERE proof_ref = ${proof.proof_ref} AND customer = ${customer} AND destination = ${destination}
        AND ringover_ref IS NULL
        AND NOT EXISTS (SELECT 1 FROM public.keyyo_forwarding WHERE ringover_ref = ${callRef})`;
    return claimed === 1 ? proof.standard : null;
  });
}
