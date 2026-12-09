// src/app/api/login-config/route.ts
//
// Public: what the login page needs before anyone is signed in. Only the
// Cloudflare Turnstile SITE key (public by design), or null when Turnstile is
// not configured. Read at run time, so setting the keys on Vercel needs a
// redeploy of the env only, not a code change.
import { NextResponse } from "next/server";
import { turnstileSiteKey } from "@/lib/turnstile";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ turnstileSiteKey: turnstileSiteKey() }, { headers: { "Cache-Control": "no-store" } });
}
