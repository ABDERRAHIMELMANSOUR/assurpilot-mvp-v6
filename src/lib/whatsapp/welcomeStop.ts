// src/lib/whatsapp/welcomeStop.ts
//
// Ends the automatic welcome (src/lib/whatsapp/welcome.ts) of a conversation in which a
// person writes. Kept apart so src/lib/whatsapp/send.ts can call it without importing the
// welcome itself (which uses send.ts).
import { prisma } from "@/lib/prisma";
import { withWhatsAppTables } from "@/lib/whatsapp/tables";
import { ACTIVE_WELCOME_STATES } from "@/lib/whatsapp/welcomeRules";

/**
 * A person (adviser, coach, administrator) writes in the conversation: the automation stops
 * there for good. Costs one UPDATE that matches nothing in the usual case.
 */
export async function stopWelcomeForManual(conversationId: string): Promise<void> {
  try {
    await withWhatsAppTables(() =>
      prisma.waConversation.updateMany({
        where: { id: conversationId, welcomeState: { in: ACTIVE_WELCOME_STATES } },
        data: { welcomeState: "MANUAL", welcomeAt: new Date(), welcomeDetail: "le conseiller a répondu" },
      })
    );
  } catch (error) {
    console.error("[whatsapp] welcome stop:", error instanceof Error ? error.message : error);
  }
}
