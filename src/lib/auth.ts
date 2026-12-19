// src/lib/auth.ts
import type { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import type { AppRole } from "@/types/next-auth";
import { TwoFactorError, checkSignInCode, sessionPassesTwoFactor } from "@/lib/twoFactor";
import { checkLoginTicket, issueLoginTicket, turnstileEnabled, verifyTurnstile } from "@/lib/turnstile";
import { TeamCodeError, checkTeamCode, sessionWithinTeamWindow } from "@/lib/teamCode";
import { LoginApprovalError, checkLoginApproval, conseillerLoginMode } from "@/lib/loginApproval";

// NextAuth signs its JWTs with NEXTAUTH_SECRET. Without it every request to
// /api/auth/* fails in production, which surfaces as a 500/502 on Vercel.
// Surface the cause at boot rather than leaving an opaque runtime failure.
const secret = process.env.NEXTAUTH_SECRET;
if (!secret && process.env.NODE_ENV === "production") {
  console.error(
    "[auth] NEXTAUTH_SECRET is not set. Add it to the Vercel project environment " +
      "variables (generate one with `openssl rand -base64 32`) — authentication " +
      "will fail without it."
  );
}

/**
 * Signals that the failure was infrastructure/configuration, not a wrong
 * password, so the UI can say so instead of blaming the user's credentials.
 */
class AuthConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthConfigurationError";
  }
}

/**
 * A sign-in step the login page must handle: "CAPTCHA_FAILED", or a 2FA code
 * (TOTP_REQUIRED / TOTP_INVALID / TOTP_LOCKED), optionally followed by
 * ":<ticket>" so the code step does not need a second Cloudflare check.
 * NextAuth hands the message back to `signIn()` as `error`.
 */
class LoginStepError extends Error {
  constructor(code: string, ticket?: string) {
    super(ticket ? `${code}:${ticket}` : code);
    this.name = "LoginStepError";
  }
}

/** Renders an unknown thrown value into something useful in the Vercel logs. */
function describeError(error: unknown): string {
  if (error && typeof error === "object") {
    const e = error as { name?: string; code?: string; message?: string };
    const parts = [e.name, e.code && `code=${e.code}`, e.message].filter(Boolean);
    if (parts.length) return parts.join(" ");
  }
  return String(error);
}

/** Extracts a header value from the raw request NextAuth hands to `authorize`. */
function headerValue(req: unknown, name: string): string {
  const headers = (req as { headers?: Record<string, string | string[] | undefined> })?.headers;
  const raw = headers?.[name];
  if (Array.isArray(raw)) return raw[0] ?? "";
  return typeof raw === "string" ? raw : "";
}

export const authOptions: NextAuthOptions = {
  secret,
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Mot de passe", type: "password" },
        // Authenticator code (6 digits), only for accounts with 2FA turned on.
        otp: { label: "Code de vérification", type: "text" },
        // Conseillers: the 6-digit code of their team for today (src/lib/teamCode.ts).
        teamCode: { label: "Code d'équipe", type: "text" },
        // Conseillers: the token of their sign-in request, once a responsable or an
        // administrator accepted it (src/lib/loginApproval.ts).
        approval: { label: "Demande de connexion", type: "text" },
        // Cloudflare Turnstile token (step 1), or the ticket the server handed
        // back after step 1 (code step). Ignored when Turnstile is not configured.
        captcha: { label: "Captcha", type: "text" },
        ticket: { label: "Ticket", type: "text" },
      },
      async authorize(credentials, req) {
        try {
          if (!credentials?.email || !credentials?.password) {
            console.error("[auth] REJECTED: email or password missing from the request");
            return null;
          }

          const email = credentials.email.trim().toLowerCase();
          const ip = headerValue(req, "x-forwarded-for");

          // Cloudflare Turnstile, before anything touches the database. On the
          // code step the ticket from step 1 stands in for it (checked below,
          // once the account is known).
          const captchaOn = turnstileEnabled();
          const viaTicket = captchaOn && !!credentials.ticket;
          if (captchaOn && !viaTicket && !(await verifyTurnstile(credentials.captcha, ip))) {
            console.error(`[auth] REJECTED: Turnstile check failed for ${email}`);
            throw new LoginStepError("CAPTCHA_FAILED");
          }

          // The database lookup is isolated so a connectivity/config failure is
          // never silently reported as "wrong password" — by far the most common
          // cause of a login that fails only once deployed.
          let user: Awaited<ReturnType<typeof prisma.user.findUnique>>;
          try {
            user = await prisma.user.findUnique({ where: { email } });
          } catch (dbError) {
            console.error(
              "[auth] DATABASE ERROR during user lookup — this is NOT a bad password. " +
                "Check DATABASE_URL (is the password percent-encoded?) and that the " +
                "schema has been applied.",
              describeError(dbError)
            );
            throw new AuthConfigurationError("database unreachable");
          }

          if (!user) {
            console.error(`[auth] REJECTED: no user row with email ${email}`);
            return null;
          }
          if (!user.isActive) {
            console.error(`[auth] REJECTED: user ${email} exists but isActive = false`);
            return null;
          }
          if (typeof user.password !== "string" || !/^\$2[aby]\$/.test(user.password)) {
            console.error(
              `[auth] REJECTED: stored password for ${email} is not a bcrypt hash ` +
                `(got ${typeof user.password}, length ${String(user.password ?? "").length}). ` +
                "Was the row seeded with a plaintext password?"
            );
            return null;
          }

          let valid: boolean;
          try {
            valid = await bcrypt.compare(credentials.password, user.password);
          } catch (compareError) {
            console.error("[auth] REJECTED: bcrypt.compare threw", describeError(compareError));
            return null;
          }
          if (!valid) {
            console.error(`[auth] REJECTED: password mismatch for ${email}`);
            return null;
          }

          if (viaTicket && !checkLoginTicket(credentials.ticket, user.id)) {
            console.error(`[auth] REJECTED: invalid or expired login ticket for ${email}`);
            throw new LoginStepError("CAPTCHA_FAILED");
          }

          // Conseillers: manual approval by their responsable or an administrator
          // (default), or today's team code (LOGIN_APPROVAL_DISABLED=1). Both only
          // Mon–Sat 09:00–18:00 Morocco time, no French holidays.
          let workUntil: Date | null;
          let approvedByHuman = false;
          if (conseillerLoginMode() === "approval") {
            try {
              workUntil = await checkLoginApproval(user, credentials.approval, ip, headerValue(req, "user-agent"));
              approvedByHuman = workUntil !== null;
            } catch (approvalError) {
              if (approvalError instanceof LoginApprovalError) {
                if (approvalError.message !== "APPROVAL_PENDING") {
                  console.error(`[auth] REJECTED: ${email} sign-in request ${approvalError.message}`);
                }
                // "APPROVAL_PENDING:<token>[:<ticket>]": the token lets the waiting
                // screen follow the request; the ticket spares a second Cloudflare check.
                const extra = approvalError.token
                  ? `${approvalError.token}${captchaOn ? `:${issueLoginTicket(user.id)}` : ""}`
                  : undefined;
                throw new LoginStepError(approvalError.message, extra);
              }
              console.error("[auth] DATABASE ERROR during sign-in approval", describeError(approvalError));
              throw new AuthConfigurationError("sign-in approval failed");
            }
          } else {
            try {
              workUntil = await checkTeamCode(user, credentials.teamCode, ip);
            } catch (teamError) {
              if (teamError instanceof TeamCodeError) {
                console.error(`[auth] REJECTED: ${email} team code ${teamError.message}`);
                const retry =
                  captchaOn && (teamError.message === "TEAM_CODE_REQUIRED" || teamError.message === "TEAM_CODE_INVALID");
                throw new LoginStepError(teamError.message, retry ? issueLoginTicket(user.id) : undefined);
              }
              console.error("[auth] DATABASE ERROR during team code check", describeError(teamError));
              throw new AuthConfigurationError("team code check failed");
            }
          }

          // Second factor, for accounts an administrator put under 2FA. A missing or
          // wrong code comes back with a ticket (when Turnstile is on) so the next
          // try does not need a new Cloudflare check.
          // A conseiller whose sign-in a responsable or an administrator just accepted
          // has passed a second factor already: no authenticator code on top.
          let tfa: "none" | "ok";
          try {
            tfa = approvedByHuman ? "ok" : await checkSignInCode(user.id, credentials.otp, ip);
          } catch (tfaError) {
            if (tfaError instanceof TwoFactorError) {
              console.error(`[auth] REJECTED: ${email} second factor ${tfaError.message}`);
              const retry = tfaError.message !== "TOTP_LOCKED" && captchaOn;
              throw new LoginStepError(tfaError.message, retry ? issueLoginTicket(user.id) : undefined);
            }
            console.error("[auth] DATABASE ERROR during 2FA check", describeError(tfaError));
            throw new AuthConfigurationError("2fa check failed");
          }
          console.info(
            `[auth] OK: ${email} authenticated as ${user.role}` +
              `${tfa === "ok" ? " with 2FA" : ""}${workUntil ? ` with ${conseillerLoginMode() === "approval" ? "approval" : "team code"}` : ""}`
          );

          // Audit trail — must never block a legitimate login if it fails.
          try {
            await prisma.user.update({
              where: { id: user.id },
              data: { lastLoginAt: new Date() },
            });
            await prisma.loginLog.create({
              data: {
                userId: user.id,
                ip,
                userAgent: headerValue(req, "user-agent"),
              },
            });
          } catch (logError) {
            console.error("[auth] login audit failed:", logError);
          }

          return {
            id: user.id,
            email: user.email,
            name: `${user.prenom} ${user.nom}`,
            role: user.role,
            teamId: user.teamId,
            superviseurId: user.superviseurId,
            tfa,
            workUntil: workUntil ? workUntil.getTime() : undefined,
          };
        } catch (error) {
          // Configuration/infrastructure failures are re-thrown so NextAuth
          // reports them as something other than "bad credentials"; the login
          // page uses that to show an accurate message. Everything else is
          // swallowed to avoid leaking which accounts exist.
          if (error instanceof AuthConfigurationError || error instanceof LoginStepError) throw error;
          console.error("[auth] REJECTED: unexpected error in authorize", describeError(error));
          return null;
        }
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.userId = user.id;
        token.role = (user.role as AppRole) ?? "CONSEILLER";
        token.teamId = user.teamId ?? null;
        token.superviseurId = user.superviseurId ?? null;
        token.tfa = user.tfa ?? "none";
        token.authAt = Date.now();
        token.workUntil = user.workUntil;
        return token;
      }
      // An open session is closed when an administrator turns 2FA on (or resets
      // it) for the account after this sign-in: the session callback then hands
      // back an empty session, which getServerSession treats as signed out.
      if (!(await sessionPassesTwoFactor(token))) token.revoked = true;
      // A conseiller's session ends with the day's window (18:00 Morocco time).
      if (!sessionWithinTeamWindow(token)) token.revoked = true;
      return token;
    },
    async session({ session, token }) {
      if (token.revoked) return {} as typeof session;
      if (session.user) {
        session.user.userId = token.userId;
        session.user.role = token.role;
        session.user.teamId = token.teamId;
        session.user.superviseurId = token.superviseurId;
        session.user.tfa = token.tfa ?? "none";
      }
      return session;
    },
  },
};
