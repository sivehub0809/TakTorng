import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ConfigMissing } from "@/components/config-missing";
import { HistoryTracker } from "@/components/app/history-tracker";
import { PwaRegister } from "@/components/push/pwa-register";
import { Splash } from "@/components/splash";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";

import "./globals.css";

// Auth depends on cookies and on runtime environment variables, so every page
// is rendered per request. This also keeps the "missing keys" screen accurate
// if the app is built before .env.local is filled in.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: t("app.name"),
    template: `%s · ${t("app.name")}`,
  },
  description: t("app.description"),
  applicationName: t("app.name"),
  manifest: "/manifest.webmanifest",
  icons: {
    icon: [
      { url: "/logo.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
  appleWebApp: {
    capable: true,
    title: t("app.name"),
    statusBarStyle: "black-translucent",
  },
  other: {
    "apple-mobile-web-app-capable": "yes",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#04060b",
  colorScheme: "dark",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();

  return (
    <html lang="en">
      <body className="min-h-dvh bg-page font-sans text-foreground antialiased">
        {configured ? (
          <>
            {/* Mobile-first dark glass column: fills the screen on phones, centered max-w-md frosted panel on desktop over the ambient dark page. */}
            <div className="app-frame relative mx-auto flex min-h-dvh w-full max-w-md flex-col overflow-x-clip">
              {children}
            </div>
            <HistoryTracker />
            <PwaRegister />
            <Splash />
          </>
        ) : (
          <ConfigMissing />
        )}
      </body>
    </html>
  );
}
