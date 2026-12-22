import type { ReactNode } from "react";

import { BottomNav } from "@/components/app/bottom-nav";

/** Tabbed app screens share the fixed bottom navigation bar. */
export default function TabsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <BottomNav />
    </>
  );
}
