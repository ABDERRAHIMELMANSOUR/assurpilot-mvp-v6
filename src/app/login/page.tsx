"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";

// Cloudflare Turnstile, loaded only when the server says it is configured.
type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  reset: (id?: string) => void;
  remove: (id?: string) => void;
};
declare global {
  interface Window { turnstile?: TurnstileApi }
}
const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  return new Promise((resolve, reject) => {
    let script = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SRC}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = TURNSTILE_SRC;
      script.async = true;
      document.head.appendChild(script);
    }
    script.addEventListener("load", () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile"))));
    script.addEventListener("error", () => reject(new Error("turnstile")));
  });
}

export default function LoginPage() {
  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [otp,      setOtp]      = useState("");
  // Second step, shown once the server says this account needs a code: the
  // authenticator code (responsables) or the team code of the day (conseillers).
  const [step,     setStep]     = useState<"password" | "otp" | "team">("password");
  const needOtp = step !== "password";
  const setNeedOtp = (on: boolean) => setStep(on ? "otp" : "password");
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);
  const router = useRouter();

  // Turnstile: site key from the server (null = not configured = no widget),
  // the current single-use token, and the ticket the server hands back after
  // step 1 so the code step does not need a second Cloudflare check.
  const [siteKey,  setSiteKey]  = useState<string | null | undefined>(undefined);
  const [captcha,  setCaptcha]  = useState("");
  const [captchaError, setCaptchaError] = useState(false);
  const [ticket,   setTicket]   = useState("");
  const widgetEl = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);

  useEffect(() => {
    fetch("/api/login-config", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { turnstileSiteKey: null }))
      .then((d: { turnstileSiteKey?: string | null }) => setSiteKey(d.turnstileSiteKey ?? null))
      .catch(() => setSiteKey(null));
  }, []);

  // The widget lives with the email/password step only.
  useEffect(() => {
    if (!siteKey || needOtp || !widgetEl.current) return;
    let cancelled = false;
    loadTurnstile()
      .then((ts) => {
        if (cancelled || !widgetEl.current) return;
        widgetId.current = ts.render(widgetEl.current, {
          sitekey: siteKey,
          language: "fr",
          theme: "dark",
          callback: (token: string) => { setCaptcha(token); setCaptchaError(false); },
          "expired-callback": () => setCaptcha(""),
          "error-callback": () => { setCaptcha(""); setCaptchaError(true); },
        });
      })
      .catch(() => setCaptchaError(true));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
      setCaptcha("");
    };
  }, [siteKey, needOtp]);

  /** A token is used once: after any refused attempt, get a fresh one. */
  const resetCaptcha = useCallback(() => {
    setCaptcha("");
    if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
  }, []);

  function backToPassword() {
    setNeedOtp(false); setOtp(""); setPassword(""); setTicket(""); setError("");
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError("");
    const res = await signIn("credentials", {
      email, password,
      otp: step === "otp" ? otp.replace(/\s/g, "") : "",
      teamCode: step === "team" ? otp.replace(/\s/g, "") : "",
      captcha: needOtp ? "" : captcha,
      ticket: needOtp ? ticket : "",
      redirect: false,
    });
    if (res?.error) {
      // NextAuth reports a rejected credential as "CredentialsSignin". The other
      // codes come from src/lib/auth.ts: CAPTCHA_FAILED (Cloudflare), TOTP_*
      // (double authentification), optionally followed by ":<ticket>".
      // Anything else (Configuration, a thrown AuthConfigurationError, a 500)
      // means the server is misconfigured — saying "wrong password" there sends
      // you hunting for the wrong problem entirely.
      const [code, newTicket] = res.error.split(":");
      if (newTicket) setTicket(newTicket);
      switch (code) {
        case "CredentialsSignin":
          // On the code step, the password is no longer accepted (changed,
          // account deactivated): start over.
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Email ou mot de passe incorrect.");
          break;
        case "CAPTCHA_FAILED":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError(needOtp
            ? "La vérification a expiré. Ressaisissez votre mot de passe."
            : "Vérification anti-robot non validée. Patientez une seconde et réessayez.");
          break;
        case "TOTP_REQUIRED":
          setNeedOtp(true);
          break;
        case "TOTP_INVALID":
          setNeedOtp(true); setOtp("");
          setError("Code incorrect ou déjà utilisé. Attendez le code suivant de votre application et réessayez.");
          break;
        case "TOTP_LOCKED":
          setNeedOtp(true); setOtp("");
          setError("Trop de codes incorrects : la connexion est bloquée 15 minutes. Contactez l'administrateur si besoin.");
          break;
        // Conseillers: the team code of the day (src/lib/teamCode.ts).
        case "TEAM_CODE_REQUIRED":
          setStep("team");
          break;
        case "TEAM_CODE_INVALID":
          setStep("team"); setOtp("");
          setError("Code d'équipe incorrect. Demandez le code du jour à votre responsable.");
          break;
        case "TEAM_CODE_LOCKED":
          setStep("team"); setOtp("");
          setError("Trop de codes incorrects : la connexion est bloquée 15 minutes. Contactez votre responsable.");
          break;
        case "TEAM_CODE_CLOSED":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Connexion des conseillers possible uniquement de 09:00 à 18:00 (heure du Maroc), du lundi au samedi.");
          break;
        case "TEAM_CODE_CLOSED_DAY":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Connexion des conseillers fermée aujourd'hui (dimanche ou jour férié).");
          break;
        case "TEAM_CODE_NO_TEAM":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Votre compte n'est rattaché à aucun responsable actif. Contactez l'administrateur.");
          break;
        default:
          resetCaptcha();
          setError(
            "Connexion au serveur impossible. Vérifiez la configuration " +
              "(base de données, variables d'environnement) — consultez /api/health."
          );
      }
      setLoading(false);
    } else {
      router.push("/"); router.refresh();
    }
  }

  const waitingCaptcha = !needOtp && (siteKey === undefined || (!!siteKey && !captcha));

  return (
    <div className="relative min-h-screen flex items-center justify-center p-4 overflow-hidden
                    bg-gradient-to-br from-navy-950 via-navy-900 to-navy-800">
      {/* Ambient cyan glow behind the card */}
      <div aria-hidden className="pointer-events-none absolute -top-40 -left-32 w-[28rem] h-[28rem] rounded-full bg-brand-500/20 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -bottom-40 -right-24 w-[24rem] h-[24rem] rounded-full bg-indigo-500/20 blur-3xl" />

      <div className="relative w-full max-w-sm animate-fade-rise">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-2">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-brand-400 to-brand-600 shadow-glow flex items-center justify-center">
              <svg className="w-5 h-5 text-navy-950" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
            </div>
            <span className="text-xl font-semibold text-white tracking-tight">AssurPilot</span>
          </div>
          <p className="text-sm text-slate-400">Gestion des appels entrants</p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-white/[0.07] backdrop-blur-xl p-6
                        shadow-[0_20px_60px_-20px_rgb(0_0_0_/_0.6)]">
          <h1 className="text-lg font-semibold text-white mb-1">Connexion</h1>
          <p className="text-sm text-slate-400 mb-6">Accédez à votre espace de travail</p>
          <form onSubmit={handleSubmit} className="space-y-4">
            {!needOtp && (<>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Adresse email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="votre@email.fr" required
                className="w-full px-3.5 py-2.5 rounded-xl text-sm text-white placeholder:text-slate-500
                           bg-white/5 border border-white/10
                           focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-transparent transition" />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-300 mb-1.5">Mot de passe</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" required
                className="w-full px-3.5 py-2.5 rounded-xl text-sm text-white placeholder:text-slate-500
                           bg-white/5 border border-white/10
                           focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-transparent transition" />
            </div>
            {siteKey && (
              <div>
                <div ref={widgetEl} className="min-h-[65px] flex justify-center" />
                {captchaError && (
                  <p className="text-xs text-rose-300 mt-1">
                    La vérification Cloudflare n&apos;a pas pu se charger. Rechargez la page ou désactivez un bloqueur de publicité.
                  </p>
                )}
              </div>
            )}
            </>)}
            {step === "team" && (
              <div>
                <p className="text-sm text-slate-300 mb-3">
                  Saisissez le code d&apos;équipe du jour (6 chiffres), affiché sur le tableau de bord de votre
                  responsable. Valable du lundi au samedi, de 09:00 à 18:00 (heure du Maroc).
                </p>
                <label className="block text-sm font-medium text-slate-300 mb-1.5">Code d&apos;équipe</label>
                <input type="text" inputMode="numeric" autoComplete="off" autoFocus
                  pattern="[0-9 ]{6,7}" maxLength={7} value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, ""))}
                  placeholder="123 456" required
                  className="w-full px-3.5 py-2.5 rounded-xl text-lg tracking-[0.4em] text-center text-white placeholder:text-slate-500
                             bg-white/5 border border-white/10
                             focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-transparent transition" />
                <button type="button" onClick={backToPassword}
                  className="mt-2 text-xs text-slate-400 hover:text-slate-200 underline">
                  Revenir à l&apos;email et au mot de passe
                </button>
              </div>
            )}
            {step === "otp" && (
              <div>
                <p className="text-sm text-slate-300 mb-3">
                  Double authentification : saisissez le code à 6 chiffres affiché par votre application
                  d&apos;authentification (Google Authenticator, Microsoft Authenticator…).
                </p>
                <label className="block text-sm font-medium text-slate-300 mb-1.5">Code de vérification</label>
                <input type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
                  pattern="[0-9 ]{6,7}" maxLength={7} value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, ""))}
                  placeholder="123 456" required
                  className="w-full px-3.5 py-2.5 rounded-xl text-lg tracking-[0.4em] text-center text-white placeholder:text-slate-500
                             bg-white/5 border border-white/10
                             focus:outline-none focus:ring-2 focus:ring-brand-400 focus:border-transparent transition" />
                <button type="button" onClick={backToPassword}
                  className="mt-2 text-xs text-slate-400 hover:text-slate-200 underline">
                  Revenir à l&apos;email et au mot de passe
                </button>
              </div>
            )}
            {error && (
              <div className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-200">{error}</div>
            )}
            <button type="submit" disabled={loading || waitingCaptcha}
              className="w-full inline-flex items-center justify-center rounded-xl py-2.5 text-sm font-semibold
                         text-navy-950 bg-gradient-to-r from-brand-400 to-brand-600 shadow-glow
                         transition-all duration-150 hover:scale-[1.02] hover:brightness-105
                         focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:ring-offset-2 focus-visible:ring-offset-navy-900
                         disabled:opacity-60 disabled:pointer-events-none">
              {loading ? "Connexion..." : needOtp ? "Valider le code" : "Se connecter"}
            </button>
          </form>
        </div>

      </div>
    </div>
  );
}
