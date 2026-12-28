// src/lib/crm/data.ts
//
// Reads of the CRM page: the lead list with its counters, one lead's fiche, the statistics and
// the "À venir" tab. Every query is narrowed to the sociétés the user may see
// (src/lib/crm/access.ts). The WhatsApp status shown is computed from the welcome message's
// own status at Meta (sent, delivered, read, failed), the client's answers and the STOP list.
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { withCrmTables } from "@/lib/crm/tables";
import {
  addDays, birthdaySendDay, feteSendDay, FETE_LABEL, leadStatusFromMessage, maskPhone, parisClock,
  type Fete, type Societe,
} from "@/lib/crm/rules";
import type { SessionUser } from "@/lib/api";
import { whatsappAccessFor } from "@/lib/whatsapp/access";
import { companyWhere } from "@/lib/whatsapp/scope";
import { hashedOptoutKey } from "@/lib/whatsapp/optout";
import { loadCrmSettings, permanentBlocker } from "@/lib/crm/whatsapp";

export type LeadFilters = {
  societes: Societe[];
  site?: string | null;
  produit?: string | null;
  from?: string | null; // AAAA-MM-JJ (Paris day of reception)
  to?: string | null;
  consent?: "oui" | "non" | null;
  waStatus?: string | null;
  q?: string | null;
  source?: "SITE" | "META" | null;
  call?: "oui" | "non" | null;
};

export function leadWhere(f: LeadFilters): Prisma.WebLeadWhereInput {
  const and: Prisma.WebLeadWhereInput[] = [{ societe: { in: f.societes } }];
  if (f.site) and.push({ siteCode: f.site });
  if (f.produit === "SANTE" || f.produit === "AUTO" || f.produit === "AUTRE") and.push({ produit: f.produit });
  if (f.source === "META") and.push({ metaLeadId: { not: null } });
  if (f.source === "SITE") and.push({ source: "SITE" });
  if (f.call === "oui") and.push({ consentCall: true });
  if (f.call === "non") and.push({ consentCall: false, metaLeadId: { not: null } });
  if (f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from)) and.push({ receivedDay: { gte: f.from } });
  if (f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to)) and.push({ receivedDay: { lte: f.to } });
  if (f.consent === "oui") and.push({ consentWhatsapp: true });
  if (f.consent === "non") and.push({ consentWhatsapp: false });
  if (f.waStatus) and.push({ waStatus: f.waStatus });
  const q = (f.q ?? "").trim().slice(0, 80);
  if (q) {
    const digits = q.replace(/\D/g, "");
    const or: Prisma.WebLeadWhereInput[] = [
      { nom: { contains: q, mode: "insensitive" } },
      { prenom: { contains: q, mode: "insensitive" } },
      { email: { contains: q, mode: "insensitive" } },
      { site: { contains: q, mode: "insensitive" } },
      { metaCampaignName: { contains: q, mode: "insensitive" } },
      { metaFormName: { contains: q, mode: "insensitive" } },
      { metaAdName: { contains: q, mode: "insensitive" } },
    ];
    if (digits.length >= 4) or.push({ phone: { contains: digits.length === 9 ? `0${digits}` : digits } });
    and.push({ OR: or });
  }
  return { AND: and };
}

// ── Live WhatsApp status ───────────────────────────────────────────────────────────────

type LiveInput = { id: string; waId: string; waStatus: string };

/** lead id -> status shown (STOP, A répondu, Lu, Délivré, Envoyé, Échec, or the stored one). */
async function liveStatuses(leads: LiveInput[]): Promise<Map<string, string>> {
  const out = new Map(leads.map((l) => [l.id, l.waStatus]));
  if (!leads.length) return out;
  const waIds = [...new Set(leads.map((l) => l.waId).filter(Boolean))];
  const [optouts, sends, convs] = await Promise.all([
    prisma.waOptout.findMany({ where: { waId: { in: [...waIds, ...waIds.map(hashedOptoutKey)] } }, select: { waId: true } }),
    prisma.crmWaSend.findMany({ where: { leadId: { in: leads.map((l) => l.id) }, kind: "BIENVENUE", messageId: { not: null } }, select: { leadId: true, messageId: true, sentAt: true } }),
    waIds.length ? prisma.waConversation.findMany({ where: { waId: { in: waIds } }, select: { waId: true, lastInboundAt: true } }) : Promise.resolve([]),
  ]);
  const stopped = new Set(optouts.map((o) => o.waId));
  const msgs = sends.length
    ? await prisma.waMessage.findMany({ where: { id: { in: sends.map((s) => s.messageId!) } }, select: { id: true, status: true } })
    : [];
  const msgStatus = new Map(msgs.map((m) => [m.id, m.status]));
  const inbound = new Map(convs.map((c) => [c.waId, c.lastInboundAt]));
  const sendOf = new Map(sends.map((s) => [s.leadId, s]));
  for (const l of leads) {
    if (l.waId && (stopped.has(l.waId) || stopped.has(hashedOptoutKey(l.waId)))) { out.set(l.id, "STOP"); continue; }
    const s = sendOf.get(l.id);
    if (!s) continue;
    const last = l.waId ? inbound.get(l.waId) : null;
    if (last && s.sentAt && last > s.sentAt) out.set(l.id, "REPONDU");
    else out.set(l.id, leadStatusFromMessage(msgStatus.get(s.messageId!) ?? "sent"));
  }
  return out;
}

/** Calls whose number is one of these (national 0XXXXXXXXX) -> count. */
async function callCounts(phones: string[]): Promise<Map<string, number>> {
  const tails = [...new Set(phones.filter((p) => /^\d{10}$/.test(p)).map((p) => p.slice(1)))];
  if (!tails.length) return new Map();
  const rows = await prisma.$queryRaw<{ tail: string; n: bigint }[]>(Prisma.sql`
    SELECT right(regexp_replace(c."callerNumber", '[^0-9]', '', 'g'), 9) AS tail, count(*) AS n
    FROM calls c
    WHERE right(regexp_replace(c."callerNumber", '[^0-9]', '', 'g'), 9) IN (${Prisma.join(tails)})
    GROUP BY 1`);
  return new Map(rows.map((r) => [`0${r.tail}`, Number(r.n)]));
}

// ── List ───────────────────────────────────────────────────────────────────────────────

export type LeadRow = {
  id: string; createdAt: string; receivedDay: string; societe: string; produit: string; siteCode: string; site: string;
  name: string; phoneMasked: string; consent: boolean; waStatus: string; calls: number; receivedCount: number; isTest: boolean;
  /** Meta lead: campaign / form, call consent (null for a website lead: not asked). */
  meta: { campaign: string; form: string; ad: string; platform: string } | null;
  consentCall: boolean | null;
  phoneVerified: string;
};

export async function listLeads(f: LeadFilters, page = 1, pageSize = 50) {
  return withCrmTables(async () => {
    const where = leadWhere(f);
    const [total, rows] = await Promise.all([
      prisma.webLead.count({ where }),
      prisma.webLead.findMany({
        where, orderBy: { createdAt: "desc" }, skip: (page - 1) * pageSize, take: pageSize,
        select: {
          id: true, createdAt: true, receivedDay: true, societe: true, produit: true, siteCode: true, site: true, prenom: true, nom: true,
          phone: true, waId: true, consentWhatsapp: true, waStatus: true, receivedCount: true, isTest: true,
          metaLeadId: true, metaCampaignName: true, metaFormName: true, metaAdName: true, metaPlatform: true, consentCall: true, phoneVerified: true,
        },
      }),
    ]);
    const [live, calls] = await Promise.all([liveStatuses(rows), callCounts(rows.map((r) => r.phone))]);
    const leads: LeadRow[] = rows.map((r) => ({
      id: r.id, createdAt: r.createdAt.toISOString(), receivedDay: r.receivedDay, societe: r.societe, produit: r.produit,
      siteCode: r.siteCode, site: r.site, name: [r.prenom, r.nom ? `${r.nom.slice(0, 1)}.` : ""].filter(Boolean).join(" ") || "—",
      phoneMasked: maskPhone(r.phone), consent: r.consentWhatsapp, waStatus: live.get(r.id) ?? r.waStatus,
      calls: calls.get(r.phone) ?? 0, receivedCount: r.receivedCount, isTest: r.isTest,
      meta: r.metaLeadId ? { campaign: r.metaCampaignName, form: r.metaFormName, ad: r.metaAdName, platform: r.metaPlatform } : null,
      consentCall: r.metaLeadId ? r.consentCall : null,
      phoneVerified: r.phoneVerified,
    }));
    return { total, page, pageSize, leads };
  });
}

/** The counters above the list (today, 7 days), within the user's sociétés. */
export async function leadCounters(societes: Societe[]) {
  return withCrmTables(async () => {
    const today = parisClock().ymd;
    const weekAgo = addDays(today, -6);
    const scope = { societe: { in: societes }, isTest: false };
    // The WhatsApp consent rate is the websites' (Meta forms do not ask it).
    const [todayByProduct, week, weekConsent, waiting, todayMeta, weekMeta, weekMetaCall] = await Promise.all([
      prisma.webLead.groupBy({ by: ["produit"], where: { ...scope, receivedDay: today }, _count: { _all: true } }),
      prisma.webLead.count({ where: { ...scope, source: "SITE", receivedDay: { gte: weekAgo } } }),
      prisma.webLead.count({ where: { ...scope, source: "SITE", receivedDay: { gte: weekAgo }, consentWhatsapp: true } }),
      prisma.webLead.count({ where: { ...scope, waStatus: "EN_ATTENTE" } }),
      prisma.webLead.count({ where: { ...scope, metaLeadId: { not: null }, receivedDay: today } }),
      prisma.webLead.count({ where: { ...scope, metaLeadId: { not: null }, receivedDay: { gte: weekAgo } } }),
      prisma.webLead.count({ where: { ...scope, metaLeadId: { not: null }, receivedDay: { gte: weekAgo }, consentCall: true } }),
    ]);
    const funnel = await whatsappFunnel(societes, weekAgo);
    const n = (p: string) => todayByProduct.find((r) => r.produit === p)?._count._all ?? 0;
    return {
      today: todayByProduct.reduce((a, r) => a + r._count._all, 0), todaySante: n("SANTE"), todayAuto: n("AUTO"), todayMeta,
      metaWeek: weekMeta, metaCallRate: weekMeta ? Math.round((weekMetaCall / weekMeta) * 100) : null,
      consentRate: week ? Math.round((weekConsent / week) * 100) : null,
      delivered: funnel.delivered, waiting,
      responseRate: funnel.delivered ? Math.round((funnel.replied / funnel.delivered) * 100) : null,
    };
  });
}

/** Welcomes of leads received since `fromDay`: sent, delivered, read, replied (within 7 days). */
async function whatsappFunnel(societes: Societe[], fromDay: string) {
  const leads = await prisma.webLead.findMany({
    where: { societe: { in: societes }, isTest: false, receivedDay: { gte: fromDay } },
    select: { id: true, waId: true, waStatus: true, consentWhatsapp: true, lineType: true },
  });
  const live = await liveStatuses(leads);
  let sent = 0, delivered = 0, read = 0, replied = 0, stop = 0;
  for (const l of leads) {
    const s = live.get(l.id) ?? l.waStatus;
    if (["ENVOYE", "DELIVRE", "LU", "REPONDU"].includes(s)) sent++;
    if (["DELIVRE", "LU", "REPONDU"].includes(s)) delivered++;
    if (["LU", "REPONDU"].includes(s)) read++;
    if (s === "REPONDU") replied++;
    if (s === "STOP") stop++;
  }
  const eligible = leads.filter((l) => l.consentWhatsapp && l.lineType === "MOBILE").length;
  return { received: leads.length, eligible, sent, delivered, read, replied, stop };
}

// ── Fiche ──────────────────────────────────────────────────────────────────────────────

export async function leadFiche(id: string, societes: Societe[], viewer: SessionUser) {
  return withCrmTables(async () => {
    const lead = await prisma.webLead.findFirst({ where: { id, societe: { in: societes } }, include: { sends: { orderBy: { createdAt: "asc" } } } });
    if (!lead) return null;
    const live = await liveStatuses([lead]);
    // Only a coach whose team has this WhatsApp reads the chat: a CPA lead may also be an ALM client.
    const access = await whatsappAccessFor(viewer);
    const conv = lead.waId && access
      ? await prisma.waConversation.findFirst({
          where: { AND: [{ waId: lead.waId }, companyWhere(access)] },
          select: { id: true, owner: { select: { prenom: true, nom: true } }, messages: { where: { deletedAt: null }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, direction: true, body: true, createdAt: true, status: true, autoStep: true } } },
        })
      : null;
    const tail = lead.phone.slice(1);
    const calls = /^\d{9}$/.test(tail)
      ? await prisma.$queryRaw<{ id: string; startedAt: Date; durationSeconds: number; label: string | null; resultat: string | null }[]>(Prisma.sql`
          SELECT c.id, c."startedAt", c."durationSeconds", l.label, r.resultat
          FROM calls c
          LEFT JOIN phone_lines l ON l.id = c."phoneLineId"
          LEFT JOIN call_results r ON r."callId" = c.id
          WHERE right(regexp_replace(c."callerNumber", '[^0-9]', '', 'g'), 9) = ${tail}
          ORDER BY c."startedAt" DESC LIMIT 10`)
      : [];
    const settings = await loadCrmSettings();
    const upcoming = upcomingForLead(lead, settings.feteList, parisClock().ymd, 365).slice(0, 3);
    return {
      id: lead.id, societe: lead.societe, produit: lead.produit, siteCode: lead.siteCode, site: lead.site, page: lead.page,
      civilite: lead.civilite, prenom: lead.prenom, nom: lead.nom, phone: lead.phone, email: lead.email, codePostal: lead.codePostal,
      dateNaissance: lead.dateNaissance, consent: lead.consentWhatsapp, consentAt: lead.consentAt?.toISOString() ?? null, consentText: lead.consentText,
      utm: lead.utm, gclid: lead.gclid, details: lead.details, receivedCount: lead.receivedCount, createdAt: lead.createdAt.toISOString(),
      source: lead.source,
      meta: lead.metaLeadId
        ? {
            leadId: lead.metaLeadId, consentCall: lead.consentCall, consentCallAt: lead.consentCallAt?.toISOString() ?? null,
            consentCallText: lead.consentCallText, phoneVerified: lead.phoneVerified,
            form: { id: lead.metaFormId, name: lead.metaFormName }, campaign: { id: lead.metaCampaignId, name: lead.metaCampaignName },
            adset: { id: lead.metaAdsetId, name: lead.metaAdsetName }, ad: { id: lead.metaAdId, name: lead.metaAdName },
            platform: lead.metaPlatform, isOrganic: lead.metaIsOrganic,
            answers: Array.isArray(lead.answers) ? (lead.answers as { question: string; answer: string }[]) : [],
          }
        : null,
      lastContactAt: lead.lastContactAt.toISOString(), isTest: lead.isTest, waStatus: live.get(lead.id) ?? lead.waStatus,
      sends: lead.sends.map((s) => ({ kind: s.kind, occasion: s.occasion, state: s.state, detail: s.detail, at: (s.sentAt ?? s.createdAt).toISOString() })),
      upcoming,
      conversation: conv
        ? {
            id: conv.id,
            owner: conv.owner ? `${conv.owner.prenom} ${conv.owner.nom}` : null,
            messages: conv.messages.reverse().map((m) => ({ id: m.id, direction: m.direction, body: m.body.slice(0, 500), at: m.createdAt.toISOString(), status: m.status, auto: !!m.autoStep })),
          }
        : null,
      calls: calls.map((c) => ({ id: c.id, at: c.startedAt.toISOString(), durationSeconds: c.durationSeconds, line: c.label, resultat: c.resultat })),
    };
  });
}

// ── À venir ────────────────────────────────────────────────────────────────────────────

type UpcomingLead = { id?: string; dateNaissance: string | null; isTest: boolean; consentWhatsapp: boolean; lineType: string; waId: string; societe: string; produit: string };

function upcomingForLead(lead: UpcomingLead, fetes: Fete[], from: string, days: number) {
  const to = addDays(from, days);
  const out: { kind: string; label: string; day: string }[] = [];
  const y = Number(from.slice(0, 4));
  for (const year of [y, y + 1]) {
    if (lead.dateNaissance) {
      const b = birthdaySendDay(lead.dateNaissance, year);
      if (b.day >= from && b.day <= to) out.push({ kind: "ANNIVERSAIRE", label: "Anniversaire", day: b.day });
    }
    for (const f of fetes) {
      const s = feteSendDay(f, year);
      if (s.day >= from && s.day <= to) out.push({ kind: "FETE", label: FETE_LABEL[f], day: s.day });
    }
  }
  return out.sort((a, b) => a.day.localeCompare(b.day));
}

export async function upcoming(societes: Societe[], days = 30) {
  return withCrmTables(async () => {
    const settings = await loadCrmSettings();
    const from = parisClock().ymd;
    const to = addDays(from, days);
    const optouts = new Set((await prisma.waOptout.findMany({ select: { waId: true } })).map((o) => o.waId));
    const all = await prisma.webLead.findMany({
      where: { societe: { in: societes } },
      orderBy: { lastContactAt: "desc" },
      select: { id: true, prenom: true, nom: true, societe: true, produit: true, dateNaissance: true, isTest: true, consentWhatsapp: true, lineType: true, waId: true },
    });
    // One line per person (the most recent lead of a number).
    const seen = new Set<string>();
    const people = all.filter((l) => {
      const k = l.waId || l.id;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const reason = (l: (typeof people)[number]) => {
      const b = permanentBlocker(l);
      if (b) return b.detail;
      if (optouts.has(l.waId) || optouts.has(hashedOptoutKey(l.waId))) return "STOP";
      return null;
    };
    const birthdays: { id: string; name: string; societe: string; produit: string; day: string; blocked: string | null; sameDayFete: string | null }[] = [];
    const feteDays = new Map<string, string>();
    const y = Number(from.slice(0, 4));
    for (const year of [y, y + 1]) for (const f of settings.feteList) {
      const s = feteSendDay(f, year);
      if (s.day >= from && s.day <= to) feteDays.set(s.day, FETE_LABEL[f]);
    }
    for (const l of people) {
      if (!l.dateNaissance) continue;
      for (const year of [y, y + 1]) {
        const b = birthdaySendDay(l.dateNaissance, year);
        if (b.day < from || b.day > to) continue;
        birthdays.push({
          id: l.id, name: [l.prenom, l.nom ? `${l.nom.slice(0, 1)}.` : ""].filter(Boolean).join(" ") || "—",
          societe: l.societe, produit: l.produit, day: b.day, blocked: reason(l), sameDayFete: feteDays.get(b.day) ?? null,
        });
      }
    }
    birthdays.sort((a, b) => a.day.localeCompare(b.day));
    const eligible = people.filter((l) => !reason(l)).length;
    const fetes = [...feteDays.entries()].map(([day, label]) => ({ day, label, recipients: eligible }));
    return {
      from, to, fetes, birthdays,
      switches: { fetes: settings.fetes, birthdays: settings.birthdays },
      cpaNote: societes.includes("CPA"),
    };
  });
}

// ── Statistics ─────────────────────────────────────────────────────────────────────────

export async function statistics(societes: Societe[]) {
  return withCrmTables(async () => {
    const today = parisClock().ymd;
    const from30 = addDays(today, -29);
    const from7 = addDays(today, -6);
    const scope = { societe: { in: societes }, isTest: false };
    const [perDay, perSite, perProduct, receipts] = await Promise.all([
      prisma.webLead.groupBy({ by: ["receivedDay"], where: { ...scope, receivedDay: { gte: from30 } }, _count: { _all: true } }),
      prisma.webLead.groupBy({ by: ["siteCode", "site", "societe"], where: { ...scope, receivedDay: { gte: from30 } }, _count: { _all: true } }),
      prisma.webLead.groupBy({ by: ["produit"], where: { ...scope, receivedDay: { gte: from30 } }, _count: { _all: true } }),
      prisma.webLeadReceipt.groupBy({ by: ["outcome"], where: { createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } }, _count: { _all: true } }),
    ]);
    const days: { day: string; n: number }[] = [];
    for (let i = 0; i < 30; i++) {
      const d = addDays(from30, i);
      days.push({ day: d, n: perDay.find((r) => r.receivedDay === d)?._count._all ?? 0 });
    }
    // Consent and answer rates per site and product, last 30 days.
    const leads30 = await prisma.webLead.findMany({
      where: { ...scope, receivedDay: { gte: from30 } },
      select: { id: true, siteCode: true, produit: true, waId: true, waStatus: true, consentWhatsapp: true },
    });
    const live = await liveStatuses(leads30);
    const rate = (rows: typeof leads30) => {
      const delivered = rows.filter((r) => ["DELIVRE", "LU", "REPONDU"].includes(live.get(r.id) ?? "")).length;
      const replied = rows.filter((r) => live.get(r.id) === "REPONDU").length;
      return {
        consent: rows.length ? Math.round((rows.filter((r) => r.consentWhatsapp).length / rows.length) * 100) : null,
        response: delivered ? Math.round((replied / delivered) * 100) : null,
      };
    };
    return {
      days,
      sites: perSite.map((s) => ({ siteCode: s.siteCode, site: s.site, societe: s.societe, n: s._count._all, ...rate(leads30.filter((l) => l.siteCode === s.siteCode)) })).sort((a, b) => b.n - a.n),
      products: perProduct.map((p) => ({ produit: p.produit, n: p._count._all, ...rate(leads30.filter((l) => l.produit === p.produit)) })),
      funnel: await whatsappFunnel(societes, from7),
      receipts: Object.fromEntries(receipts.map((r) => [r.outcome, r._count._all])),
    };
  });
}
