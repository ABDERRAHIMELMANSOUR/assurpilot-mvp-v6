// src/app/api/crm/upcoming/route.ts — birthdays and fêtes of the next 30 days.
import type { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireCrm, societesFor } from "@/lib/crm/access";
import { upcoming } from "@/lib/crm/data";
import { noStore } from "@/lib/crm/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireCrm();
    return noStore(await upcoming(societesFor(access, req.nextUrl.searchParams.get("societe"))));
  } catch (error) {
    return handleApiError(error, "crm upcoming");
  }
}
