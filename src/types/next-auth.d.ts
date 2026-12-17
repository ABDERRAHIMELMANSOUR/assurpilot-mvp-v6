// src/types/next-auth.d.ts
//
// Module augmentation so the extra fields our credentials provider puts on the
// session/JWT are typed everywhere instead of being reached through `as any`.
import type { DefaultSession } from "next-auth";

export type AppRole = "ADMINISTRATEUR" | "SUPERVISEUR" | "CONSEILLER";

declare module "next-auth" {
  interface Session {
    user: {
      userId: string;
      role: AppRole;
      teamId: string | null;
      superviseurId: string | null;
      /** "ok" when this session passed the authenticator code (the CRM requires it). */
      tfa?: "none" | "ok";
    } & DefaultSession["user"];
  }

  interface User {
    role: string;
    teamId: string | null;
    superviseurId: string | null;
    /** "ok" when the sign-in passed the authenticator code, "none" when the account has no 2FA. */
    tfa?: "none" | "ok";
    /** Conseillers: end of the day's sign-in window (ms), 18:00 Morocco time. */
    workUntil?: number;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    userId: string;
    role: AppRole;
    teamId: string | null;
    superviseurId: string | null;
    tfa?: "none" | "ok";
    /** Sign-in time (ms), compared with the date of the 2FA secret. */
    authAt?: number;
    /** Conseillers: the session ends at this instant (ms), 18:00 Morocco time. */
    workUntil?: number;
    /** Set once the session no longer passes the 2FA rules: treated as signed out. */
    revoked?: boolean;
  }
}
