import type { ReactNode } from "react";

import { BottomNav } from "@/components/app/bottom-nav";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { fetchUnreadNotificationCount } from "@/lib/notifications/query";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * Tabbed app screens share the fixed bottom navigation bar and the live
 * unread-notification count. The server seeds the count so the badge is
 * correct on first paint; the client provider keeps it in sync via Realtime.
 */
export default async function TabsLayout({ children }: { children: ReactNode }) {
  let userId: string | null = null;
  let initialUnreadCount = 0;

  if (isSupabaseConfigured()) {
    try {
      const supabase = await createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        userId = user.id;
        try {
          initialUnreadCount = await fetchUnreadNotificationCount(supabase);
        } catch {
          // The notification table may not be migrated yet; the badge starts at 0.
        }
      }
    } catch {
      // Fall through: children still render their own auth redirect.
    }
  }

  return (
    <NotificationsProvider userId={userId} initialUnreadCount={initialUnreadCount}>
      {children}
      <BottomNav />
    </NotificationsProvider>
  );
}
