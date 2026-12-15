// src/lib/metaAdsReport.ts
//
// The real results of the Meta "click to WhatsApp" ads, per campaign and per ad.
//
// Ads Manager only counts a conversation when WhatsApp hands Meta the ad's click id
// (ctwa_clid), and for most clients it does not (clicks from Facebook never carry it),
// so Meta under-counts. AssurPilot knows better: a client's first message carries the ad
// (referral: the ad id even without the click id) or is the ad's prefilled message
// (src/lib/whatsapp/adPrefill.ts). This joins those conversations with Meta's spend and
// clicks (Marketing API insights) to give the true count and cost per conversation.
//
// Meta side, optional: META_ADS_ACCOUNT_ID (ad account, digits) and a token with ads_read,
// META_ADS_ACCESS_TOKEN (falls back to WHATSAPP_ACCESS_TOKEN). Without them the report
// still counts the conversations, without spend.
import { prisma } from "@/lib/prisma";
import { graphVersion, accessToken, numberForPhoneNumberId } from "@/lib/whatsapp/config";

const PARIS = "Europe/Paris";

/** YYYY-MM-DD of an instant, in Paris time. */
export function parisDay(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: PARIS, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

export type AdLine = {
  adId: string | null;
  adName: string;
  campaignId: string | null;
  campaignName: string;
  spend: number | null;
  clicks: number | null;
  /** Conversations Ads Manager counts (messaging conversations started). */
  metaConversations: number | null;
  /** Conversations from this ad that reached AssurPilot. */
  conversations: number;
  /** Of which Meta got the click id for (the only ones it can count). */
  withClickId: number;
  interesse: number;
  curieux: number;
  pasInteresse: number;
  /** Numbers the clients wrote to (display numbers or labels). */
  numbers: string[];
};

export type CampaignLine = Omit<AdLine, "adId" | "adName" | "numbers"> & { ads: AdLine[] };

export type MetaAdsReport = {
  since: string;
  until: string;
  meta: { configured: boolean; error: string | null };
  totals: Omit<CampaignLine, "campaignId" | "campaignName" | "ads">;
  campaigns: CampaignLine[];
};

type Insight = {
  ad_id: string;
  ad_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  spend?: string;
  inline_link_clicks?: string;
  actions?: { action_type: string; value: string }[];
};

const CONVERSATION_ACTION = "onsite_conversion.messaging_conversation_started_7d";

function metaConfig() {
  const accountId = (process.env.META_ADS_ACCOUNT_ID ?? "").replace(/^act_/, "").trim();
  const token = (process.env.META_ADS_ACCESS_TOKEN ?? "").trim() || accessToken();
  return { accountId, token, configured: !!(accountId && token) };
}

/** Meta's spend, clicks and counted conversations per ad over [since, until] (Paris days). */
async function fetchInsights(since: string, until: string): Promise<{ rows: Insight[]; configured: boolean; error: string | null }> {
  const cfg = metaConfig();
  if (!cfg.configured) return { rows: [], configured: false, error: null };
  const params = new URLSearchParams({
    level: "ad",
    fields: "ad_id,ad_name,campaign_id,campaign_name,spend,inline_link_clicks,actions",
    time_range: JSON.stringify({ since, until }),
    limit: "500",
    access_token: cfg.token,
  });
  let url: string | null = `https://graph.facebook.com/${graphVersion()}/act_${cfg.accountId}/insights?${params}`;
  const rows: Insight[] = [];
  try {
    for (let page = 0; url && page < 10; page++) {
      const res: Response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const body = (await res.json().catch(() => ({}))) as { data?: Insight[]; paging?: { next?: string }; error?: { message?: string } };
      if (!res.ok) return { rows, configured: true, error: body.error?.message ?? `Meta a répondu ${res.status}` };
      rows.push(...(body.data ?? []));
      url = body.paging?.next ?? null;
    }
    return { rows, configured: true, error: null };
  } catch (error) {
    return { rows, configured: true, error: error instanceof Error ? error.message : "Meta injoignable" };
  }
}

function num(v: string | undefined): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function emptyCounts() {
  return { conversations: 0, withClickId: 0, interesse: 0, curieux: 0, pasInteresse: 0 };
}

/** Adds b's figures into a (null stays null only while both are null). */
function addNullable(a: number | null, b: number | null): number | null {
  return a === null && b === null ? null : (a ?? 0) + (b ?? 0);
}

export async function buildMetaAdsReport(since: string, until: string): Promise<MetaAdsReport> {
  // A margin of a day on each side, then the exact Paris days in memory.
  const from = new Date(`${since}T00:00:00Z`);
  from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(`${until}T23:59:59Z`);
  to.setUTCDate(to.getUTCDate() + 1);

  const [convs, insights] = await Promise.all([
    prisma.waConversation.findMany({
      where: {
        OR: [
          { adReferralAt: { gte: from, lte: to } },
          { adPrefillAt: { gte: from, lte: to } },
        ],
      },
      select: {
        adSourceId: true,
        adHeadline: true,
        ctwaClid: true,
        adReferralAt: true,
        adPrefillAt: true,
        leadStatus: true,
        lastInboundPhoneNumberId: true,
      },
    }),
    fetchInsights(since, until),
  ]);

  const byAd = new Map<string, AdLine>();
  const insightOf = new Map(insights.rows.map((r) => [r.ad_id, r]));

  const lineFor = (adId: string | null, headline: string | null): AdLine => {
    const key = adId ?? "";
    let line = byAd.get(key);
    if (!line) {
      const ins = adId ? insightOf.get(adId) : undefined;
      line = {
        adId,
        adName: ins?.ad_name ?? (adId ? headline ?? `Pub ${adId}` : "Pub non identifiée par Meta (message pré-rempli)"),
        campaignId: ins?.campaign_id ?? null,
        campaignName: ins?.campaign_name ?? (adId ? "Campagne inconnue" : "Pub non identifiée"),
        spend: null,
        clicks: null,
        metaConversations: null,
        ...emptyCounts(),
        numbers: [],
      };
      byAd.set(key, line);
    }
    return line;
  };

  for (const c of convs) {
    const at = c.adReferralAt ?? c.adPrefillAt;
    if (!at) continue;
    const day = parisDay(at);
    if (day < since || day > until) continue;
    const line = lineFor(c.adSourceId, c.adHeadline);
    line.conversations++;
    if (c.ctwaClid) line.withClickId++;
    if (c.leadStatus === "INTERESSE") line.interesse++;
    else if (c.leadStatus === "CURIEUX") line.curieux++;
    else if (c.leadStatus === "PAS_INTERESSE") line.pasInteresse++;
    const n = numberForPhoneNumberId(c.lastInboundPhoneNumberId);
    const label = n ? n.displayNumber || n.label : null;
    if (label && !line.numbers.includes(label)) line.numbers.push(label);
  }

  // Meta's figures, including ads that spent without bringing anyone.
  for (const ins of insights.rows) {
    const line = lineFor(ins.ad_id, null);
    line.adName = ins.ad_name ?? line.adName;
    line.campaignId = ins.campaign_id ?? line.campaignId;
    line.campaignName = ins.campaign_name ?? line.campaignName;
    line.spend = num(ins.spend);
    line.clicks = num(ins.inline_link_clicks);
    line.metaConversations = num(ins.actions?.find((a) => a.action_type === CONVERSATION_ACTION)?.value);
  }

  const campaigns = new Map<string, CampaignLine>();
  for (const ad of byAd.values()) {
    const key = ad.campaignId ?? `?${ad.campaignName}`;
    let camp = campaigns.get(key);
    if (!camp) {
      camp = { campaignId: ad.campaignId, campaignName: ad.campaignName, spend: null, clicks: null, metaConversations: null, ...emptyCounts(), ads: [] };
      campaigns.set(key, camp);
    }
    camp.ads.push(ad);
    camp.spend = addNullable(camp.spend, ad.spend);
    camp.clicks = addNullable(camp.clicks, ad.clicks);
    camp.metaConversations = addNullable(camp.metaConversations, ad.metaConversations);
    camp.conversations += ad.conversations;
    camp.withClickId += ad.withClickId;
    camp.interesse += ad.interesse;
    camp.curieux += ad.curieux;
    camp.pasInteresse += ad.pasInteresse;
  }

  const list = [...campaigns.values()]
    .map((c) => ({ ...c, ads: c.ads.sort((a, b) => b.conversations - a.conversations || (b.spend ?? 0) - (a.spend ?? 0)) }))
    .sort((a, b) => (b.spend ?? 0) - (a.spend ?? 0) || b.conversations - a.conversations);

  const totals = list.reduce(
    (t, c) => ({
      spend: addNullable(t.spend, c.spend),
      clicks: addNullable(t.clicks, c.clicks),
      metaConversations: addNullable(t.metaConversations, c.metaConversations),
      conversations: t.conversations + c.conversations,
      withClickId: t.withClickId + c.withClickId,
      interesse: t.interesse + c.interesse,
      curieux: t.curieux + c.curieux,
      pasInteresse: t.pasInteresse + c.pasInteresse,
    }),
    { spend: null as number | null, clicks: null as number | null, metaConversations: null as number | null, ...emptyCounts() }
  );

  return { since, until, meta: { configured: insights.configured, error: insights.error }, totals, campaigns: list };
}
