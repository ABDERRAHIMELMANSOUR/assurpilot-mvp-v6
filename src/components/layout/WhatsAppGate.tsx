// src/components/layout/WhatsAppGate.tsx
//
// Server-side guard of the WhatsApp pages: an account whose team has no WhatsApp
// (src/lib/whatsapp/access.ts) is sent back to its home page, even with a typed URL.
import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { whatsappAccessFor } from "@/lib/whatsapp/access";

export default async function WhatsAppGate({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.userId) redirect("/login");
  if (!(await whatsappAccessFor(session.user))) redirect("/");
  return <>{children}</>;
}
