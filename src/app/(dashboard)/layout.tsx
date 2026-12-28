// src/app/(dashboard)/layout.tsx
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import Sidebar from "@/components/layout/Sidebar";
import { ToastProvider } from "@/components/ui/Toast";
import { whatsappAccessFor } from "@/lib/whatsapp/access";
import WhatsAppNotifier from "@/components/ui/WhatsAppNotifier";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  // WhatsApp menu and alerts only for the teams that have one (checked again by every API).
  const hasWhatsApp = !!session.user?.userId && !!(await whatsappAccessFor(session.user).catch(() => null));

  return (
    // The provider wraps the sidebar too: it raises the admin's coach-action alerts.
    <ToastProvider>
      {/* Column on small screens (top bar + drawer), row from lg up. */}
      <div className="flex flex-col lg:flex-row min-h-screen bg-[var(--app-bg)]">
        <Sidebar hasWhatsApp={hasWhatsApp} />
        <main className="flex-1 min-w-0 overflow-auto">{children}</main>
      </div>
      {/* New client messages on WhatsApp: sound, side pop-up, browser notification. */}
      <WhatsAppNotifier hasWhatsApp={hasWhatsApp} />
    </ToastProvider>
  );
}
