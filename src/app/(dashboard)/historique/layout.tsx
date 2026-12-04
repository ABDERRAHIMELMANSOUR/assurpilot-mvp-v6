// src/app/(dashboard)/historique/layout.tsx
//
// The call history is open only to accounts an administrator granted it to (and to
// administrators). Checked on the server against the database, so the page never
// renders for anyone else; the API checks again on every request.
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { historyScopeFor } from "@/lib/historyAccess";

export const dynamic = "force-dynamic";

export default async function HistoriqueLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  const scope = await historyScopeFor(session.user).catch(() => null);
  if (!scope) redirect("/");
  return <>{children}</>;
}
