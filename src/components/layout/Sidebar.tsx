"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { WhatsAppAlertSettings } from "@/components/ui/WhatsAppNotifier";
import { useEffect, useState } from "react";
import { useRoutingAlerts } from "@/lib/routingAlerts";
import { useWhatsAppUnread } from "@/lib/whatsapp/notify";

/**
 * Whether this account was granted the call history (by an administrator). Only
 * decides whether the menu entry shows; the page and its API check on the server.
 */
function useHistoryAccess(enabled: boolean): boolean {
  const [granted, setGranted] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetch("/api/history/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setGranted(!!d?.scope); })
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled]);
  return granted;
}

/* ── Icons ──────────────────────────────────────────────────────────────── */
// 24×24 outline paths (Heroicons style), drawn at 18px in the menu.
const ICONS = {
  phone:    "M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z",
  chart:    "M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z",
  home:     "M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6",
  chat:     "M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z",
  route:    "M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4",
  history:  "M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z",
  users:    "M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z",
  user:     "M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z",
  activity: "M13 10V3L4 14h7v7l9-11h-7z",
  upload:   "M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12",
  trophy:   "M5 3h14M7 3v4a5 5 0 0010 0V3M5 5H3a3 3 0 003 3M19 5h2a3 3 0 01-3 3M12 12v4m-4 4h8m-6-4h4",
  building: "M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4",
  bell:     "M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9",
  key:      "M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z",
  shield:   "M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z",
  list:     "M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01",
  cog:      "M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065zM15 12a3 3 0 11-6 0 3 3 0 016 0z",
  plug:     "M13 10V3L4 14h7v7l9-11h-7z",
  link:     "M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1",
  heart:    "M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z",
  car:      "M8 17a2 2 0 11-4 0 2 2 0 014 0zM20 17a2 2 0 11-4 0 2 2 0 014 0zM4 17H3V11l2-5h11l3 5h2v6h-1M8 17h8M5 11h14",
  crm:      "M10 6H5a2 2 0 00-2 2v9a2 2 0 002 2h14a2 2 0 002-2V8a2 2 0 00-2-2h-5m-4 0V5a2 2 0 114 0v1m-4 0a2 2 0 104 0m-5 8a2 2 0 100-4 2 2 0 000 4zm0 0c1.306 0 2.417.835 2.83 2M9 14a3.001 3.001 0 00-2.83 2M15 11h3m-3 4h2",
  mail:     "M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z",
  logout:   "M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1",
  menu:     "M4 6h16M4 12h16M4 18h16",
  close:    "M6 18L18 6M6 6l12 12",
} as const;
type IconName = keyof typeof ICONS;

function Icon({ name, className = "w-[18px] h-[18px]" }: { name: IconName; className?: string }) {
  return (
    <svg className={`${className} flex-shrink-0`} fill="none" stroke="currentColor" strokeWidth={1.75} viewBox="0 0 24 24" aria-hidden>
      <path strokeLinecap="round" strokeLinejoin="round" d={ICONS[name]} />
    </svg>
  );
}

/* ── Navigation model ───────────────────────────────────────────────────── */
/**
 * The menu is described as data: one list of sections per role. Adding a future
 * module (CRM, emailing …) is a new item or section here, nothing else.
 * `soon` items are shown greyed out with a « Bientôt » tag and are not links.
 */
type NavItem = {
  href: string; label: string; icon: IconName; soon?: boolean;
  badge?: number;
  /** "whatsapp": green, counts conversations with unread client messages. Default: coach actions. */
  badgeKind?: "whatsapp";
};
type NavSection = { title?: string; items: NavItem[] };

/** Relation client: the CRM (admin + coaches), and Emailing still « Bientôt » (admin only). */
const SHOW_UPCOMING_MODULES = true;
const UPCOMING_MODULES: NavSection = {
  title: "Relation client",
  items: [
    { href: "/crm",      label: "CRM",      icon: "crm" },
    { href: "/emailing", label: "Emailing", icon: "mail", soon: true },
  ],
};

function buildNav(role: string, opts: { hasHistory: boolean; hasWhatsApp: boolean; routingUnread: number; whatsappUnread: number }): NavSection[] {
  const { hasHistory, hasWhatsApp, routingUnread, whatsappUnread } = opts;
  const wa = { badge: whatsappUnread, badgeKind: "whatsapp" as const };
  const history: NavItem[] = hasHistory
    ? [{ href: "/historique", label: "Historique des appels", icon: "history" }]
    : [];
  const account: NavSection = {
    title: "Mon compte",
    items: [{ href: "/profil", label: "Mon profil", icon: "user" }],
  };

  if (role === "SUPERVISEUR") {
    return [
      {
        title: "Tableau de bord",
        items: [
          { href: "/superviseur",            label: "Vue d'ensemble", icon: "home" },
          { href: "/superviseur/mes-appels", label: "Mes appels",     icon: "phone" },
          { href: "/superviseur/appels",     label: "Appels équipe",  icon: "list" },
          ...history,
        ],
      },
      // Only teams that have a WhatsApp (src/lib/whatsapp/access.ts).
      ...(hasWhatsApp ? [{
        title: "WhatsApp",
        items: [
          { href: "/superviseur/whatsapp",             label: "WhatsApp équipe",      icon: "chat", ...wa },
          { href: "/superviseur/whatsapp/dispatching", label: "Dispatching WhatsApp", icon: "route" },
        ] as NavItem[],
      }] : []),
      { title: "Relation client", items: [{ href: "/crm", label: "CRM", icon: "crm" }] },
      {
        title: "Équipe",
        items: [
          { href: "/superviseur/equipe",   label: "Mon équipe", icon: "users" },
          { href: "/superviseur/activite", label: "Activité",   icon: "activity" },
        ],
      },
      account,
    ];
  }

  if (role === "ADMINISTRATEUR") {
    return [
      {
        title: "Tableau de bord",
        items: [
          { href: "/admin",                      label: "Vue globale",           icon: "home" },
          { href: "/admin/appels",               label: "Tous les appels",       icon: "phone" },
          { href: "/historique",                 label: "Historique des appels", icon: "history" },
          { href: "/admin/appels/import",        label: "Import fichier",        icon: "upload" },
          { href: "/admin/classement",           label: "Classement",            icon: "trophy" },
          { href: "/admin/statistiques-lignes",  label: "Statistiques lignes",   icon: "chart" },
        ],
      },
      {
        title: "WhatsApp",
        items: [
          { href: "/admin/whatsapp",             label: "Tous les chats WhatsApp", icon: "chat", ...wa },
          { href: "/admin/whatsapp/dispatching", label: "Dispatching WhatsApp",    icon: "route" },
          { href: "/admin/pubs-meta",            label: "Pubs Meta",               icon: "chart" },
        ],
      },
      ...(SHOW_UPCOMING_MODULES ? [UPCOMING_MODULES] : []),
      {
        // Entity workspaces: each opens a view restricted to that entity's
        // coaches, conseillers and calls.
        title: "Entités",
        items: [
          { href: "/admin/entites/CPA", label: "Équipe CPA", icon: "building" },
          { href: "/admin/entites/ALM", label: "Équipe ALM", icon: "building" },
        ],
      },
      {
        title: "Gestion",
        items: [
          { href: "/admin/utilisateurs",            label: "Utilisateurs",            icon: "users" },
          { href: "/admin/conseillers",             label: "Conseillers",             icon: "user" },
          { href: "/admin/coachs",                  label: "Coachs",                  icon: "users" },
          { href: "/admin/demandes-routage",        label: "Demandes de routage",     icon: "bell", badge: routingUnread },
          { href: "/admin/activite",                label: "Activité",                icon: "activity" },
          { href: "/admin/historique-acces",        label: "Accès historique",        icon: "key" },
          { href: "/admin/double-authentification", label: "Double authentification", icon: "shield" },
        ],
      },
      {
        title: "Configuration",
        items: [
          { href: "/admin/resultats",       label: "Résultats d'appel",           icon: "list" },
          { href: "/admin/keyyo",           label: "Config. Keyyo",               icon: "cog" },
          { href: "/admin/whatsapp/config", label: "Config. WhatsApp",            icon: "cog" },
          { href: "/admin/azzur",           label: "Intégration AZZUR (Santé)",   icon: "heart" },
          { href: "/admin/proassur",        label: "Intégration ProAssur (Auto)", icon: "car" },
        ],
      },
      account,
    ];
  }

  // CONSEILLER (default)
  return [
    {
      items: [
        { href: "/conseiller",          label: "Mes appels",       icon: "phone" },
        { href: "/conseiller/stats",    label: "Mes statistiques", icon: "chart" },
        ...(hasWhatsApp ? [{ href: "/conseiller/whatsapp", label: "WhatsApp", icon: "chat", ...wa } as NavItem] : []),
        ...history,
      ],
    },
    account,
  ];
}

/* ── Pieces ─────────────────────────────────────────────────────────────── */
function NavLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const pathname = usePathname();
  const active   = pathname === item.href;
  const badge    = item.badge ?? 0;
  const badgeLabel = item.badgeKind === "whatsapp"
    ? `${badge} conversation(s) WhatsApp avec des messages non lus`
    : `${badge} action(s) de coach non lue(s)`;

  if (item.soon) {
    return (
      <span className="nav-link nav-link-disabled" aria-disabled title="Module bientôt disponible">
        <Icon name={item.icon} />
        <span className="truncate">{item.label}</span>
        <span className="ml-auto rounded-full bg-slate-100 px-2 py-px text-[11px] font-medium text-slate-500">
          Bientôt
        </span>
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`nav-link ${active ? "nav-link-active" : ""}`}
    >
      <Icon name={item.icon} className={`w-[18px] h-[18px] ${active ? "text-brand-700" : "text-slate-500"}`} />
      <span className="truncate">{item.label}</span>
      {badge > 0 && (
        <span
          className={`ml-auto min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center ${
            item.badgeKind === "whatsapp" ? "bg-emerald-500 text-white" : "bg-amber-400 text-ink"}`}
          title={badgeLabel}
          aria-label={badgeLabel}
        >
          {badge > 99 ? "99+" : badge}
        </span>
      )}
    </Link>
  );
}

const roleLabel: Record<string, string> = {
  CONSEILLER:     "Conseiller",
  SUPERVISEUR:    "Coach",
  ADMINISTRATEUR: "Administrateur",
};
const roleBadgeCls: Record<string, string> = {
  CONSEILLER:     "bg-brand-50 text-brand-800",
  SUPERVISEUR:    "bg-amber-50 text-amber-800",
  ADMINISTRATEUR: "bg-slate-100 text-slate-700",
};

function Logo() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-7 h-7 rounded-lg bg-brand-500 flex items-center justify-center flex-shrink-0">
        <Icon name="phone" className="w-4 h-4 text-white" />
      </div>
      <span className="text-[17px] font-semibold text-ink tracking-[-0.01em]">AssurPilot</span>
    </div>
  );
}

export default function Sidebar({ hasWhatsApp }: { hasWhatsApp: boolean }) {
  const { data: session } = useSession();
  const user = session?.user as any;
  const role = user?.role ?? "CONSEILLER";
  // Coach actions not yet read by an administrator: badge + alert toasts.
  const routingUnread = useRoutingAlerts(role === "ADMINISTRATEUR");
  // Administrators always have the history; others only once granted.
  const hasHistory = useHistoryAccess(!!user && role !== "ADMINISTRATEUR");
  // Conversations with unread client messages, read by the WhatsApp notifier.
  const whatsappUnread = useWhatsAppUnread();

  // Small screens: the menu is a drawer opened from the top bar.
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => { setOpen(false); }, [pathname]);

  const sections = buildNav(role, { hasHistory, hasWhatsApp, routingUnread, whatsappUnread });
  const initials = user?.name?.split(" ").map((n: string) => n[0]).join("").slice(0, 2).toUpperCase();

  return (
    <>
      {/* Top bar, small screens only */}
      <div className="lg:hidden fixed inset-x-0 top-0 z-40 h-14 bg-white border-b border-slate-200 flex items-center justify-between px-4">
        <Logo />
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="relative p-2 -mr-2 rounded-lg text-slate-600 hover:text-ink hover:bg-slate-100"
          aria-label="Ouvrir le menu"
        >
          <Icon name="menu" className="w-5 h-5" />
          {routingUnread > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500" />}
          {whatsappUnread > 0 && <span className={`absolute top-1.5 w-2 h-2 rounded-full bg-emerald-500 ${routingUnread > 0 ? "right-4" : "right-1.5"}`} />}
        </button>
      </div>
      {/* Spacer so page content starts below the fixed top bar */}
      <div className="lg:hidden h-14 w-full flex-shrink-0" aria-hidden />

      {open && (
        <div className="lg:hidden fixed inset-0 z-40 bg-slate-900/30" onClick={() => setOpen(false)} aria-hidden />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col
                    transition-transform duration-200 ease-out
                    lg:sticky lg:top-0 lg:h-screen lg:translate-x-0 lg:flex-shrink-0
                    ${open ? "translate-x-0" : "-translate-x-full"}`}
      >
        {/* Logo */}
        <div className="h-16 px-5 flex items-center justify-between flex-shrink-0">
          <Logo />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:text-ink hover:bg-slate-100"
            aria-label="Fermer le menu"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-3 pb-4 overflow-y-auto" aria-label="Navigation principale">
          {sections.map((section, i) => (
            <div key={section.title ?? `s${i}`} className={section.title ? "" : "pt-2"}>
              {section.title && <p className="nav-section">{section.title}</p>}
              <div className="space-y-0.5">
                {section.items.map((item) => (
                  <NavLink key={item.href} item={item} onNavigate={() => setOpen(false)} />
                ))}
              </div>
            </div>
          ))}
        </nav>

        {/* User info + logout */}
        <div className="px-3 py-3 border-t border-slate-200 flex-shrink-0">
          {hasWhatsApp && <WhatsAppAlertSettings isAdmin={role === "ADMINISTRATEUR"} />}
          <div className="flex items-center gap-3 rounded-lg px-2 py-2">
            <div className="w-8 h-8 rounded-full bg-ink flex items-center justify-center text-[11px] font-semibold text-white flex-shrink-0">
              {initials}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-ink truncate">{user?.name}</p>
              <span className={`badge !text-[11px] !px-2 !py-0 mt-0.5 ${roleBadgeCls[role]}`}>{roleLabel[role]}</span>
            </div>
            <button
              onClick={() => signOut({ callbackUrl: "/login" })}
              className="p-2 rounded-lg text-slate-500 hover:text-rose-700 hover:bg-rose-50 transition-colors"
              title="Déconnexion"
              aria-label="Déconnexion"
            >
              <Icon name="logout" className="w-[18px] h-[18px]" />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
