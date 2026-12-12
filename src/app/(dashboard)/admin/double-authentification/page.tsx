"use client";
// Double authentification (code TOTP à 6 chiffres) des responsables : activation
// compte par compte, QR code à scanner, réinitialisation, déblocage, retrait,
// et journal. Réservé aux administrateurs (layout /admin + API).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { useToast } from "@/components/ui/Toast";
import { errorMessage, fetchJson } from "@/lib/fetchJson";

type Status = "OFF" | "PENDING_SELF" | "ACTIVE_NOT_SCANNED" | "ACTIVE";
type UserRow = {
  userId: string; nom: string; prenom: string; email: string; role: string; isActive: boolean;
  teamName: string | null; hasHistoryAccess: boolean; status: Status;
  confirmedAt: string | null; lockedUntil: string | null; updatedAt: string | null;
};
type LogRow = { id: string; createdAt: string; action: string; userName: string; actorName: string; ip: string };
type Enrollment = { qrDataUrl: string; secret: string; otpauthUri: string; status: Status };

const ROLE_LABEL: Record<string, string> = { ADMINISTRATEUR: "Administrateur", SUPERVISEUR: "Coach", CONSEILLER: "Conseiller" };
const STATUS: Record<Status, { label: string; cls: string }> = {
  OFF: { label: "Désactivée", cls: "badge-gray" },
  PENDING_SELF: { label: "En attente du 1er code", cls: "badge-amber" },
  ACTIVE_NOT_SCANNED: { label: "Active · pas encore utilisée", cls: "badge-amber" },
  ACTIVE: { label: "Active", cls: "badge-green" },
};
const ACTION_LABEL: Record<string, { label: string; cls: string }> = {
  ENABLE: { label: "Activée", cls: "badge-green" },
  RESET: { label: "Réinitialisée", cls: "badge-blue" },
  DISABLE: { label: "Retirée", cls: "badge-red" },
  UNLOCK: { label: "Débloquée", cls: "badge-blue" },
  CONFIRM: { label: "1er code validé", cls: "badge-green" },
  LOGIN_FAIL: { label: "Code incorrect", cls: "badge-amber" },
  LOCKED: { label: "Bloquée 15 min", cls: "badge-red" },
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric" }) + " " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
}

export default function DoubleAuthentificationPage() {
  const toast = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const { data: session } = useSession();
  const myId = session?.user?.userId ?? null;

  const [users, setUsers] = useState<UserRow[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [filter, setFilter] = useState("RESPONSABLES");
  const [search, setSearch] = useState("");
  // The QR code being shown, and for whom.
  const [shown, setShown] = useState<{ user: UserRow; enrollment: Enrollment } | null>(null);
  const [confirmCode, setConfirmCode] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await fetchJson<{ users: UserRow[]; log: LogRow[] }>("/api/admin/two-factor", { cache: "no-store" });
      setUsers(data.users);
      setLog(data.log);
    } catch (e) {
      toastRef.current.error(errorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function act(user: UserRow, action: "enable" | "reset" | "qr" | "unlock" | "disable") {
    const name = `${user.prenom} ${user.nom}`;
    if (action === "reset" && !confirm(`Réinitialiser la double authentification de ${name} ?\n\nL'ancien code de son application ne fonctionnera plus et ses sessions ouvertes seront fermées. Il faudra scanner le nouveau QR code.`)) return;
    if (action === "disable" && !confirm(`Retirer la double authentification de ${name} ?\n\nLe mot de passe seul suffira de nouveau pour se connecter.`)) return;
    setBusy(user.userId);
    try {
      const res = await fetchJson<Enrollment | { ok: true }>("/api/admin/two-factor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.userId, action }),
        cache: "no-store",
      });
      if ("qrDataUrl" in res) {
        setConfirmCode("");
        setShown({ user, enrollment: res });
      } else {
        toast.success(action === "unlock" ? `${name} : connexion débloquée` : `${name} : double authentification retirée`);
      }
      if (action !== "qr") await load();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  async function confirmOwn() {
    setBusy("confirm");
    try {
      await fetchJson("/api/admin/two-factor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm", code: confirmCode.replace(/\s/g, "") }),
      });
      toast.success("Double authentification active. Reconnectez-vous avec votre code.");
      setShown(null);
      // The current session did not pass the code: sign in again with it.
      await signOut({ callbackUrl: "/login" });
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(null);
    }
  }

  const rows = useMemo(() => {
    const s = search.trim().toLowerCase();
    return users.filter((u) =>
      (filter === "RESPONSABLES" ? u.hasHistoryAccess || u.role !== "CONSEILLER"
        : filter === "ON" ? u.status !== "OFF"
        : filter === "OFF" ? u.status === "OFF"
        : true) &&
      (!s || `${u.prenom} ${u.nom} ${u.email} ${u.teamName ?? ""}`.toLowerCase().includes(s))
    );
  }, [users, filter, search]);
  const activeCount = users.filter((u) => u.status !== "OFF").length;

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="page-title">Double authentification</h1>
        <p className="page-subtitle">
          Pour les comptes choisis ici, un code à 6 chiffres d&apos;une application d&apos;authentification
          (Google Authenticator, Microsoft Authenticator…) est demandé à chaque connexion, après le mot de passe.
          À l&apos;activation, faites scanner le QR code par la personne. Ses sessions déjà ouvertes sont fermées.
          Chaque action est journalisée.
        </p>
      </div>

      <div className="card overflow-hidden">
        <div className="p-4 flex flex-wrap items-center gap-3 border-b border-slate-100">
          <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)}>
            <option value="RESPONSABLES">Responsables (coachs, accès historique, admins)</option>
            <option value="ON">Avec double authentification ({activeCount})</option>
            <option value="OFF">Sans double authentification</option>
            <option value="">Tous les comptes listés</option>
          </select>
          <input className="input w-64" placeholder="Rechercher un nom, une équipe…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        {loading ? (
          <div className="p-10 text-center text-sm text-slate-400">Chargement…</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="table-th">Compte</th>
                <th className="table-th">Rôle</th>
                <th className="table-th">Équipe</th>
                <th className="table-th">Double authentification</th>
                <th className="table-th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => {
                const isMe = u.userId === myId;
                const disabled = busy === u.userId;
                return (
                  <tr key={u.userId} className="border-t border-slate-100">
                    <td className="table-td">
                      <p className="font-medium text-slate-900">
                        {u.prenom} {u.nom}{isMe && <span className="text-slate-400"> (vous)</span>}
                        {!u.isActive && <span className="text-slate-400"> (inactif)</span>}
                      </p>
                      <p className="text-xs text-slate-400">{u.email}</p>
                    </td>
                    <td className="table-td">
                      {ROLE_LABEL[u.role] ?? u.role}
                      {u.hasHistoryAccess && u.role !== "ADMINISTRATEUR" && <span className="block text-xs text-slate-400">Accès historique</span>}
                    </td>
                    <td className="table-td">{u.teamName ?? "—"}</td>
                    <td className="table-td">
                      <span className={`badge text-xs ${STATUS[u.status].cls}`}>{STATUS[u.status].label}</span>
                      {u.lockedUntil && (
                        <span className="block text-xs text-rose-600 mt-1">Bloquée jusqu&apos;à {fmt(u.lockedUntil).slice(-5)}</span>
                      )}
                    </td>
                    <td className="table-td text-right whitespace-nowrap space-x-2">
                      {u.status === "OFF" ? (
                        <button className="btn btn-primary text-xs" disabled={disabled || !u.isActive} onClick={() => act(u, "enable")}>
                          Activer
                        </button>
                      ) : (
                        <>
                          {u.status !== "ACTIVE" && (
                            <button className="btn btn-secondary text-xs" disabled={disabled} onClick={() => act(u, "qr")}>QR code</button>
                          )}
                          {u.lockedUntil && (
                            <button className="btn btn-secondary text-xs" disabled={disabled} onClick={() => act(u, "unlock")}>Débloquer</button>
                          )}
                          <button className="btn btn-secondary text-xs" disabled={disabled} onClick={() => act(u, "reset")}>Réinitialiser</button>
                          <button className="btn btn-danger text-xs" disabled={disabled} onClick={() => act(u, "disable")}>Retirer</button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && (
                <tr><td colSpan={5} className="table-td text-center text-slate-400 py-8">Aucun compte.</td></tr>
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="p-4 border-b border-slate-100">
          <h2 className="text-sm font-semibold text-slate-900">Journal (100 dernières entrées)</h2>
        </div>
        <table className="w-full text-sm">
          <thead>
            <tr>
              <th className="table-th">Date</th>
              <th className="table-th">Action</th>
              <th className="table-th">Compte</th>
              <th className="table-th">Par</th>
              <th className="table-th">IP</th>
            </tr>
          </thead>
          <tbody>
            {log.map((r) => (
              <tr key={r.id} className="border-t border-slate-100">
                <td className="table-td whitespace-nowrap">{fmt(r.createdAt)}</td>
                <td className="table-td"><span className={`badge text-xs ${ACTION_LABEL[r.action]?.cls ?? "badge-gray"}`}>{ACTION_LABEL[r.action]?.label ?? r.action}</span></td>
                <td className="table-td">{r.userName || "—"}</td>
                <td className="table-td">{r.actorName || "—"}</td>
                <td className="table-td text-slate-500">{r.ip || ""}</td>
              </tr>
            ))}
            {!loading && log.length === 0 && (
              <tr><td colSpan={5} className="table-td text-center text-slate-400 py-8">Aucune entrée pour l&apos;instant.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {shown && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-navy-950/50 backdrop-blur-[2px] animate-fade-rise" onClick={() => setShown(null)}>
          <div className="card w-full max-w-md p-6 space-y-4" onClick={(e) => e.stopPropagation()}>
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                QR code de {shown.user.prenom} {shown.user.nom}
              </h2>
              <p className="text-sm text-slate-500 mt-1">
                À scanner dans l&apos;application d&apos;authentification (bouton « + » puis « Scanner un QR code »).
                Ne le partagez qu&apos;avec la personne concernée.
              </p>
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={shown.enrollment.qrDataUrl} alt="QR code de double authentification" className="mx-auto w-60 h-60" />
            <div>
              <p className="text-xs text-slate-500">Ou saisie manuelle de la clé :</p>
              <p className="font-mono text-sm text-slate-900 break-all select-all bg-slate-50 rounded-lg px-3 py-2 mt-1">{shown.enrollment.secret}</p>
            </div>
            {shown.enrollment.status === "PENDING_SELF" ? (
              <div className="space-y-2">
                <p className="text-sm text-slate-600">
                  C&apos;est votre propre compte : saisissez le code affiché par l&apos;application pour activer la
                  double authentification. Vous serez ensuite invité à vous reconnecter avec ce code.
                </p>
                <div className="flex gap-2">
                  <input className="input flex-1 text-center tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code"
                    maxLength={7} placeholder="123456" value={confirmCode}
                    onChange={(e) => setConfirmCode(e.target.value.replace(/[^0-9 ]/g, ""))} />
                  <button className="btn btn-primary" disabled={busy === "confirm" || confirmCode.replace(/\s/g, "").length !== 6} onClick={confirmOwn}>
                    Valider
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                La double authentification est déjà exigée pour ce compte : à sa prochaine connexion, la personne
                saisira le code à 6 chiffres de l&apos;application. Ce QR code reste consultable ici tant qu&apos;aucun
                code n&apos;a été utilisé.
              </p>
            )}
            <div className="text-right">
              <button className="btn btn-secondary" onClick={() => setShown(null)}>Fermer</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
