import type { ReactNode } from "react";

import { BottomNav } from "@/components/app/bottom-nav";

/**
 * Tabbed screens share the fixed bottom navigation bar. The unread-count
 * providers live one level up in app/(app)/layout.tsx so pushed screens also
 * receive live chat events and app-wide alerts.
 */
export default function TabsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <BottomNav />
    </>
  );
}
