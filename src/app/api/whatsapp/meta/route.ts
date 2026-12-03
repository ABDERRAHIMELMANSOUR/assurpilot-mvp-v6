// src/app/api/whatsapp/meta/route.ts
//
// GET: what the chat panel needs besides the conversations:
//   - the templates as Meta knows them (status, category, body text with its
//     {{n}}, which variable is the adviser's name) for the preview before sending;
//   - the viewer's own name (the adviser variable when they write for themselves);
//   - the people the viewer may assign a conversation to (none for a conseiller;
//     self + direct reports for a coach; every active conseiller and coach for an admin).
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { handleApiError, requireUser } from "@/lib/api";
import { directReportsWhere } from "@/lib/scope";
import { loadTemplates } from "@/lib/whatsapp/templates";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();

    let where: Prisma.UserWhereInput | null = null;
    if (user.role === "ADMINISTRATEUR") where = { isActive: true, role: { in: ["CONSEILLER", "SUPERVISEUR"] } };
    if (user.role === "SUPERVISEUR") where = { isActive: true, OR: [{ id: user.userId }, directReportsWhere(user.userId)] };

    const [assignees, me, templates] = await Promise.all([
      where
        ? prisma.user.findMany({
            where,
            select: { id: true, nom: true, prenom: true, role: true, superviseurId: true },
            orderBy: [{ nom: "asc" }, { prenom: "asc" }],
          })
        : Promise.resolve([]),
      prisma.user.findUnique({ where: { id: user.userId }, select: { id: true, nom: true, prenom: true } }),
      loadTemplates(),
    ]);

    return NextResponse.json({
      templates: templates.templates,
      templatesFromMeta: templates.fromMeta,
      me,
      assignees,
    });
  } catch (error) {
    return handleApiError(error, "GET /api/whatsapp/meta");
  }
}
