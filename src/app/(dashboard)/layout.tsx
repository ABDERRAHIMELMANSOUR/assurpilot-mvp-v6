// src/app/(dashboard)/layout.tsx
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import Sidebar from "@/components/layout/Sidebar";
import { ToastProvider } from "@/components/ui/Toast";
import WhatsAppNotifier from "@/components/ui/WhatsAppNotifier";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await getServerSession(authOptions);
  if (!session) redirect("/login");

  return (
    // The provider wraps the sidebar too: it raises the admin's coach-action alerts.
    <ToastProvider>
      <div className="flex min-h-screen bg-slate-50">
        <Sidebar />
        <main className="flex-1 overflow-auto">{children}</main>
      </div>
      {/* New client messages on WhatsApp: sound, side pop-up, browser notification. */}
      <WhatsAppNotifier />
    </ToastProvider>
  );
}
