// src/app/(dashboard)/crm/layout.tsx
//
// Relation client › CRM: administrator and coaches only, and only with a session that passed
// the authenticator code (2FA). Checked on the server, like /admin; the API checks it again.
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { crmAccessFor } from "@/lib/crm/access";

export default async function CrmLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");
  if (session.user.role !== "ADMINISTRATEUR" && session.user.role !== "SUPERVISEUR") redirect("/");

  const access = await crmAccessFor(session.user);
  if ("refused" in access) {
    return (
      <div className="p-4 sm:p-6 lg:p-8 max-w-3xl mx-auto">
        <h1 className="page-title">CRM</h1>
        <div className="card p-6 mt-5 space-y-2">
          <p className="font-medium text-ink">{access.refused}</p>
          <p className="text-sm text-slate-500">
            Le CRM contient les coordonnées des prospects : il n&apos;est ouvert qu&apos;aux sessions validées par le code de
            l&apos;application d&apos;authentification. Demandez à l&apos;administrateur d&apos;activer la double authentification sur
            votre compte, puis reconnectez-vous.
          </p>
        </div>
      </div>
    );
  }
  return <>{children}</>;
}
