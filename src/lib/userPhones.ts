// src/lib/userPhones.ts
//
// The rules for saving an account's one or two direct lines. A line decides whose
// call it is, so a second line can only belong to one active account.
import { prisma } from "@/lib/prisma";
import { badRequest, conflict } from "@/lib/api";
import { LINE_ROUTES, normalizePhone } from "@/lib/phone";

type Lines = { phoneNumber: string; phoneNumber2: string };

/**
 * Throws when `next` can't be saved. Two accounts sharing a MAIN line is tolerated as
 * before (one person may have a CPA and an ALM account); anything involving a second
 * line is refused. `nameHolder`: say who has the number (administrators only).
 */
export async function assertPhonesAllowed(
  next: Lines,
  opts: { userId?: string; nameHolder: boolean }
): Promise<void> {
  const main = normalizePhone(next.phoneNumber);
  const second = normalizePhone(next.phoneNumber2);
  if (next.phoneNumber2.trim() && second.length < 9) throw badRequest("Le deuxième numéro n'est pas un numéro de téléphone valide");
  if (second && second === main) throw badRequest("Le deuxième numéro est identique au premier");
  if (second && LINE_ROUTES.some((l) => l.numero === second)) {
    throw badRequest("Le deuxième numéro est une ligne du standard : elle ne peut pas être la ligne directe d'un conseiller");
  }
  if (!main && !second) return;

  const others = await prisma.user.findMany({
    where: {
      role: { in: ["CONSEILLER", "SUPERVISEUR"] },
      isActive: true,
      ...(opts.userId ? { id: { not: opts.userId } } : {}),
    },
    select: { nom: true, prenom: true, phoneNumber: true, phoneNumber2: true },
  });
  for (const o of others) {
    const oMain = normalizePhone(o.phoneNumber);
    const oSecond = normalizePhone(o.phoneNumber2);
    const taken = second && (second === oMain || second === oSecond) ? next.phoneNumber2
      : main && main === oSecond ? next.phoneNumber
        : null;
    if (taken) {
      const holder = opts.nameHolder ? `à ${o.prenom} ${o.nom}`.trim() : "à un autre compte";
      throw conflict(`Le numéro ${taken.trim()} est déjà attribué ${holder}`);
    }
  }
}
