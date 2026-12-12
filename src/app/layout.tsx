// src/app/layout.tsx
import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "./providers";
import { getSiteUrlObject } from "@/lib/site-url";

export const metadata: Metadata = {
  // Resolved defensively — see src/lib/site-url.ts. A raw
  // `new URL(process.env.SOMETHING)` here runs during static generation and
  // fails the whole build with `TypeError: Invalid URL` if the variable is
  // malformed rather than merely absent.
  metadataBase: getSiteUrlObject(),
  title: "AssurPilot — Gestion des appels",
  description: "Plateforme de gestion des appels entrants pour assurances",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="fr">
      <head>
        {/* Inter: the UI typeface. Loaded by the browser, so the build never
            depends on reaching Google Fonts; the system font shows meanwhile. */}
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" />
      </head>
      <body className="bg-[var(--app-bg)] text-slate-900 antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
