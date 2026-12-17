// src/app/api/crm/stats/route.ts — CRM statistics (30 days) of the user's sociétés.
import type { NextRequest } from "next/server";
import { handleApiError } from "@/lib/api";
import { requireCrm, societesFor } from "@/lib/crm/access";
import { statistics } from "@/lib/crm/data";
import { noStore } from "@/lib/crm/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const access = await requireCrm();
    return noStore(await statistics(societesFor(access, req.nextUrl.searchParams.get("societe"))));
  } catch (error) {
    return handleApiError(error, "crm stats");
  }
}
