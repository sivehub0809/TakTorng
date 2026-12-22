import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

import { ConfigMissing } from "@/components/config-missing";
import { HistoryTracker } from "@/components/app/history-tracker";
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
  icons: { icon: "/logo.svg" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const configured = isSupabaseConfigured();

  return (
    <html lang="en">
      <body className="min-h-dvh bg-page font-sans text-foreground antialiased">
        {configured ? (
          <>
            {/* Mobile-first column: fills the screen on phones, centered max-w-md panel on desktop with the soft gray page behind it. */}
            <div className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col overflow-x-clip bg-background md:border-x md:border-border">
              {children}
            </div>
            <HistoryTracker />
            <Splash />
          </>
        ) : (
          <ConfigMissing />
        )}
      </body>
    </html>
  );
}
