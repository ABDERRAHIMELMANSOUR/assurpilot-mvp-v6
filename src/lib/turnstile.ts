// src/lib/turnstile.ts
//
// Cloudflare Turnstile on the sign-in page (bot / brute-force protection), and
// the short "login ticket" that lets the 2FA step go through without a second
// Turnstile challenge.
//
// Turned on only when BOTH variables are set (otherwise sign-in works as before):
//   TURNSTILE_SITE_KEY    public key, sent to the login page at run time
//   TURNSTILE_SECRET_KEY  secret key, used here to check the token with Cloudflare
//
// Why a ticket: a Turnstile token is single-use. Step 1 (email + password)
// consumes it; if the account then needs its authenticator code, step 2 would
// fail on the same token. So when step 1 passes Turnstile AND the password,
// the server hands back a ticket (HMAC, bound to the account, valid 10 minutes)
// that replaces Turnstile for the code step(s). The password is still checked
// at every step, and wrong codes still count towards the 2FA lockout.
import { createHmac, timingSafeEqual } from "crypto";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const TICKET_TTL_MS = 10 * 60_000;

export function turnstileSiteKey(): string | null {
  const site = process.env.TURNSTILE_SITE_KEY?.trim();
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  return site && secret ? site : null;
}

export function turnstileEnabled(): boolean {
  return turnstileSiteKey() !== null;
}

/**
 * Checks a widget token with Cloudflare. A token Cloudflare rejects (bot,
 * expired, already used) fails. If Cloudflare itself cannot be reached, the
 * sign-in is let through (logged): an outage at Cloudflare must not lock the
 * whole team out, and the password (and 2FA) are still required.
 */
export async function verifyTurnstile(token: string | undefined, ip: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) return true;
  if (!token) return false;
  const body = new URLSearchParams({ secret, response: token });
  const remoteip = ip.split(",")[0]?.trim();
  if (remoteip) body.set("remoteip", remoteip);
  try {
    const res = await fetch(VERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(8000) });
    if (!res.ok) {
      console.error(`[turnstile] siteverify HTTP ${res.status} — sign-in let through`);
      return true;
    }
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (!data.success) console.error("[turnstile] token rejected:", data["error-codes"]?.join(",") ?? "");
    return data.success === true;
  } catch (error) {
    console.error("[turnstile] Cloudflare unreachable — sign-in let through:", error);
    return true;
  }
}

function ticketKey(): string {
  return `assurpilot-login-ticket:${process.env.NEXTAUTH_SECRET ?? ""}`;
}

function sign(payload: string): string {
  return createHmac("sha256", ticketKey()).update(payload).digest("base64url");
}

/** A ticket for `userId`, valid 10 minutes. URL-safe. */
export function issueLoginTicket(userId: string): string {
  const exp = Date.now() + TICKET_TTL_MS;
  const payload = `${Buffer.from(userId).toString("base64url")}.${exp}`;
  return `${payload}.${sign(payload)}`;
}

/** Whether `ticket` was issued by this server, for `userId`, and has not expired. */
export function checkLoginTicket(ticket: string | undefined, userId: string): boolean {
  if (!ticket) return false;
  const parts = ticket.split(".");
  if (parts.length !== 3) return false;
  const [uid, exp, mac] = parts;
  const expected = Buffer.from(sign(`${uid}.${exp}`));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
  if (Buffer.from(uid, "base64url").toString() !== userId) return false;
  return Number(exp) > Date.now();
}
