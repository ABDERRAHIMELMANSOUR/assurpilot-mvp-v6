// src/lib/crm/gdpr.ts
//
// GDPR of the CRM: deletion on a prospect's request, the nightly purge (3 years after the last
// contact, CNIL rule for insurance prospects; receipt journal 90 days) and the audit journal.
// The audit never holds client data in clear.
import { prisma } from "@/lib/prisma";
import type { SessionUser } from "@/lib/api";
import { withCrmTables } from "@/lib/crm/tables";
import { RECEIPT_RETENTION_DAYS, RETENTION_DAYS } from "@/lib/crm/rules";
import { hashedOptoutKey, recordOptout, removeOptout } from "@/lib/whatsapp/optout";
import { deletedPhoneKey } from "@/lib/crm/metaLeadRules";

export type AuditAction = "SUPPRESSION" | "EXPORT" | "SITE_CREE" | "SITE_REVOQUE" | "REGLAGE" | "STOP_RETIRE" | "PURGE" | "IMPORT_META";

async function actorName(user: SessionUser | null): Promise<string> {
  if (!user) return "système";
  const u = await prisma.user.findUnique({ where: { id: user.userId }, select: { prenom: true, nom: true } });
  return u ? `${u.prenom} ${u.nom}` : user.userId;
}

export async function audit(user: SessionUser | null, action: AuditAction, detail: string): Promise<void> {
  try {
    await withCrmTables(async () =>
      prisma.crmAudit.create({ data: { actorId: user?.userId ?? null, actorName: await actorName(user), action, detail: detail.slice(0, 300) } })
    );
  } catch (error) {
    console.error("[crm] audit:", error instanceof Error ? error.message : error);
  }
}

/**
 * Deletes every lead of this prospect's phone (all sociétés), their planned and past automatic
 * sends and, when asked, their WhatsApp messages in AssurPilot. The number stays on the STOP list
 * as a hash, so it is never contacted again. Calls and AZZUR / ProAssur fiches are not touched.
 */
export async function deleteOnRequest(leadId: string, user: SessionUser, alsoMessages: boolean) {
  return withCrmTables(async () => {
    const lead = await prisma.webLead.findUnique({ where: { id: leadId }, select: { phone: true, waId: true } });
    if (!lead) return null;
    const leads = await prisma.webLead.deleteMany({ where: { phone: lead.phone } });
    let messages = 0;
    // Meta still holds the lead for up to 90 days: its import must not bring the prospect back.
    if (!lead.waId && lead.phone) await recordOptout(deletedPhoneKey(lead.phone), "RGPD", "suppression sur demande");
    if (lead.waId) {
      await removeOptout(lead.waId);
      await recordOptout(hashedOptoutKey(lead.waId), "RGPD", "suppression sur demande");
      if (alsoMessages) {
        const conv = await prisma.waConversation.findUnique({ where: { waId: lead.waId }, select: { id: true } });
        if (conv) {
          const ids = (await prisma.waMessage.findMany({ where: { conversationId: conv.id }, select: { id: true } })).map((m) => m.id);
          await prisma.waMedia.deleteMany({ where: { messageId: { in: ids } } });
          // Messages are removed for good, and the conversation with them (no name, no number left).
          messages = (await prisma.waMessage.deleteMany({ where: { conversationId: conv.id } })).count;
          await prisma.waConversation.delete({ where: { id: conv.id } });
        }
      }
    }
    await audit(user, "SUPPRESSION", `${leads.count} lead(s)${alsoMessages ? `, ${messages} message(s) WhatsApp` : ""} supprimé(s) sur demande`);
    return { leads: leads.count, messages };
  });
}

/** Nightly: leads past retention and old receipts. */
export async function purge(now: Date = new Date()): Promise<{ leads: number; receipts: number }> {
  return withCrmTables(async () => {
    const leads = await prisma.webLead.deleteMany({ where: { lastContactAt: { lt: new Date(now.getTime() - RETENTION_DAYS * 86400_000) } } });
    const receipts = await prisma.webLeadReceipt.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - RECEIPT_RETENTION_DAYS * 86400_000) } } });
    if (leads.count) await audit(null, "PURGE", `${leads.count} lead(s) de plus de 3 ans supprimé(s)`);
    return { leads: leads.count, receipts: receipts.count };
  });
}

/** A client who writes on WhatsApp is a new contact: the retention clock of their leads restarts. */
export async function touchLeadsOfConversations(conversationIds: string[]): Promise<void> {
  if (!conversationIds.length) return;
  try {
    const convs = await prisma.waConversation.findMany({ where: { id: { in: conversationIds } }, select: { waId: true } });
    const waIds = convs.map((c) => c.waId).filter(Boolean);
    if (waIds.length) await withCrmTables(() => prisma.webLead.updateMany({ where: { waId: { in: waIds } }, data: { lastContactAt: new Date() } }));
  } catch (error) {
    console.error("[crm] touch leads:", error instanceof Error ? error.message : error);
  }
}
