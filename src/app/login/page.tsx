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
  // authenticator code (responsables) or the team code of the day (conseillers),
  // or the waiting screen while a responsable validates a conseiller's sign-in.
  const [step,     setStep]     = useState<"password" | "otp" | "team" | "waiting">("password");
  const needOtp = step !== "password";
  const setNeedOtp = (on: boolean) => setStep(on ? "otp" : "password");
  const [error,    setError]    = useState("");
  const [notice,   setNotice]   = useState("");
  // Waiting screen (src/lib/loginApproval.ts): the request's token, its deadline,
  // and who was asked (the responsable, or only the administrators).
  const [approval, setApproval] = useState("");
  const [waitInfo, setWaitInfo] = useState<{ expiresAt: string | null; routedTo: "responsable" | "admin" }>({
    expiresAt: null, routedTo: "responsable",
  });
  const [clock,    setClock]    = useState(() => Date.now());
  const finishing = useRef(false);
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
          theme: "light",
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
    setNeedOtp(false); setOtp(""); setPassword(""); setTicket(""); setError(""); setNotice("");
    setApproval(""); finishing.current = false;
  }

  /** The request was accepted: sign in for real with its token (password checked again). */
  const finishApproved = useCallback(async (token: string, freshTicket?: string) => {
    if (finishing.current) return;
    finishing.current = true;
    const res = await signIn("credentials", {
      email, password, otp: "", teamCode: "", captcha: "",
      approval: token,
      ticket: freshTicket || ticket,
      redirect: false,
    });
    if (res?.error) {
      const code = res.error.split(":")[0];
      backToPassword();
      setError(code === "APPROVAL_REJECTED"
        ? "Votre connexion a été refusée."
        : code === "CredentialsSignin"
          ? "Email ou mot de passe incorrect."
          : "La validation a expiré avant l'ouverture de la session. Reconnectez-vous pour envoyer une nouvelle demande.");
      return;
    }
    router.push("/"); router.refresh();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, password, ticket, router]);

  // Waiting screen: ask the server every 3 s, whether the tab is visible or not
  // (a hidden tab is slowed down by the browser, not stopped), so the conseiller
  // enters as soon as the request is accepted.
  useEffect(() => {
    if (step !== "waiting" || !approval) return;
    let stopped = false;
    const check = async () => {
      try {
        const r = await fetch("/api/login-approval", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: approval, action: "status" }),
          cache: "no-store",
        });
        if (!r.ok || stopped) return;
        const d = (await r.json()) as {
          status: string; expiresAt: string | null; routedTo: "responsable" | "admin"; decidedBy: string | null; ticket?: string;
        };
        if (stopped) return;
        if (d.status === "PENDING") {
          setWaitInfo({ expiresAt: d.expiresAt, routedTo: d.routedTo });
        } else if (d.status === "APPROVED") {
          stopped = true;
          setNotice("Connexion acceptée. Ouverture de votre espace…");
          await finishApproved(approval, d.ticket);
        } else {
          stopped = true;
          backToPassword();
          setError(d.status === "REJECTED"
            ? `Votre connexion a été refusée${d.decidedBy ? ` par ${d.decidedBy}` : ""}. Contactez votre responsable si besoin.`
            : d.status === "CANCELLED"
              ? "Cette demande a été annulée (une nouvelle demande a peut-être été envoyée depuis un autre onglet)."
              : "Demande expirée : personne ne l'a validée à temps. Reconnectez-vous pour envoyer une nouvelle demande.");
        }
      } catch {
        // Network hiccup: the next round tries again.
      }
    };
    void check();
    const poll = setInterval(check, 3000);
    const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => { stopped = true; clearInterval(poll); clearInterval(tick); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, approval, finishApproved]);

  async function cancelRequest() {
    const token = approval;
    backToPassword();
    setNotice("Demande de connexion annulée.");
    try {
      await fetch("/api/login-approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, action: "cancel" }),
      });
    } catch {
      // It will expire on its own.
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true); setError(""); setNotice("");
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
      const [code, second, third] = res.error.split(":");
      // APPROVAL_PENDING:<request token>[:<ticket>]; the others: CODE[:<ticket>].
      const newTicket = code === "APPROVAL_PENDING" ? third : second;
      if (newTicket) setTicket(newTicket);
      switch (code) {
        // Conseillers: manual validation by their responsable or an administrator.
        case "APPROVAL_PENDING":
          setApproval(second ?? "");
          setWaitInfo({ expiresAt: null, routedTo: "responsable" });
          finishing.current = false;
          setStep("waiting");
          break;
        case "APPROVAL_REJECTED":
          backToPassword();
          setError("Votre connexion a été refusée. Contactez votre responsable si besoin.");
          break;
        case "APPROVAL_EXPIRED":
          backToPassword();
          setError("Demande expirée. Reconnectez-vous pour envoyer une nouvelle demande.");
          break;
        case "APPROVAL_CLOSED":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Connexion des conseillers possible uniquement de 09:00 à 18:00 (heure du Maroc), du lundi au samedi.");
          break;
        case "APPROVAL_CLOSED_DAY":
          if (needOtp) backToPassword(); else resetCaptcha();
          setError("Connexion des conseillers fermée aujourd'hui (dimanche ou jour férié).");
          break;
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
    <div className="relative min-h-screen flex items-center justify-center p-4 bg-[var(--app-bg)]">

      <div className="relative w-full max-w-sm animate-fade-rise">
        <div className="text-center mb-8">
          <div className="inline-flex items-center gap-2 mb-2">
            <div className="w-8 h-8 rounded-lg bg-brand-500 flex items-center justify-center">
              <svg className="w-4 h-4 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
              </svg>
            </div>
            <span className="text-xl font-semibold text-ink tracking-[-0.01em]">AssurPilot</span>
          </div>
          <p className="text-sm text-slate-500">Gestion des appels entrants</p>
        </div>

        <div className="card p-7">
          <h1 className="text-lg font-semibold text-ink mb-1">Connexion</h1>
          <p className="text-sm text-slate-500 mb-6">Accédez à votre espace de travail</p>
          <form onSubmit={handleSubmit} className="space-y-4">
            {!needOtp && (<>
            <div>
              <label className="label">Adresse email</label>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)}
                placeholder="votre@email.fr" required
                className="input h-10" />
            </div>
            <div>
              <label className="label">Mot de passe</label>
              <input type="password" value={password} onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••" required
                className="input h-10" />
            </div>
            {siteKey && (
              <div>
                <div ref={widgetEl} className="min-h-[65px] flex justify-center" />
                {captchaError && (
                  <p className="text-xs text-rose-700 mt-1">
                    La vérification Cloudflare n&apos;a pas pu se charger. Rechargez la page ou désactivez un bloqueur de publicité.
                  </p>
                )}
              </div>
            )}
            </>)}
            {step === "waiting" && (
              <WaitingScreen
                expiresAt={waitInfo.expiresAt}
                routedTo={waitInfo.routedTo}
                now={clock}
                email={email}
                onCancel={cancelRequest}
              />
            )}
            {step === "team" && (
              <div>
                <p className="text-sm text-slate-600 mb-3">
                  Saisissez le code d&apos;équipe du jour (6 chiffres), affiché sur le tableau de bord de votre
                  responsable. Valable du lundi au samedi, de 09:00 à 18:00 (heure du Maroc).
                </p>
                <label className="label">Code d&apos;équipe</label>
                <input type="text" inputMode="numeric" autoComplete="off" autoFocus
                  pattern="[0-9 ]{6,7}" maxLength={7} value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, ""))}
                  placeholder="123 456" required
                  className="input h-12 text-lg tracking-[0.4em] text-center" />
                <button type="button" onClick={backToPassword}
                  className="mt-2 text-xs text-slate-500 hover:text-ink underline">
                  Revenir à l&apos;email et au mot de passe
                </button>
              </div>
            )}
            {step === "otp" && (
              <div>
                <p className="text-sm text-slate-600 mb-3">
                  Double authentification : saisissez le code à 6 chiffres affiché par votre application
                  d&apos;authentification (Google Authenticator, Microsoft Authenticator…).
                </p>
                <label className="label">Code de vérification</label>
                <input type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus
                  pattern="[0-9 ]{6,7}" maxLength={7} value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/[^0-9 ]/g, ""))}
                  placeholder="123 456" required
                  className="input h-12 text-lg tracking-[0.4em] text-center" />
                <button type="button" onClick={backToPassword}
                  className="mt-2 text-xs text-slate-500 hover:text-ink underline">
                  Revenir à l&apos;email et au mot de passe
                </button>
              </div>
            )}
            {error && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>
            )}
            {notice && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{notice}</div>
            )}
            {step !== "waiting" && (
              <button type="submit" disabled={loading || waitingCaptcha}
                className="btn btn-primary btn-lg w-full">
                {loading ? "Connexion..." : needOtp ? "Valider le code" : "Se connecter"}
              </button>
            )}
          </form>
        </div>

      </div>
    </div>
  );
}

/** "Connexion en attente": shown to a conseiller until a responsable or an administrator decides. */
function WaitingScreen({ expiresAt, routedTo, now, email, onCancel }: {
  expiresAt: string | null;
  routedTo: "responsable" | "admin";
  now: number;
  email: string;
  onCancel: () => void;
}) {
  const left = expiresAt ? Math.max(0, Math.floor((new Date(expiresAt).getTime() - now) / 1000)) : null;
  const mmss = left === null ? "" : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
  return (
    <div className="text-center" role="status" aria-live="polite">
      <div className="mx-auto mb-4 h-10 w-10 rounded-full border-[3px] border-slate-200 border-t-brand-500 animate-spin" aria-hidden />
      <h2 className="text-base font-semibold text-ink mb-1">Connexion en attente</h2>
      <p className="text-sm text-slate-600">
        {routedTo === "responsable"
          ? "Veuillez attendre que votre responsable ou un administrateur valide votre accès."
          : "Veuillez attendre qu'un administrateur valide votre accès."}
      </p>
      <p className="text-xs text-slate-500 mt-2">
        Vous entrerez automatiquement dès la validation. Gardez cette page ouverte.
      </p>
      <p className="text-xs text-slate-400 mt-1 truncate">{email}</p>
      {mmss && (
        <p className="text-xs text-slate-500 mt-3">
          La demande expire dans <span className="font-mono font-semibold text-ink">{mmss}</span>
        </p>
      )}
      <button type="button" onClick={onCancel} className="btn btn-secondary w-full mt-5">
        Annuler la demande
      </button>
    </div>
  );
}
