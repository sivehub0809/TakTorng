import type { ReactNode } from "react";

import { ChatAlertHost } from "@/components/chat/chat-alert-host";
import { ChatsProvider } from "@/components/chat/chats-provider";
import { E2eeProvider } from "@/components/e2ee/e2ee-provider";
import { NotificationsProvider } from "@/components/notifications/notifications-provider";
import { PresenceProvider } from "@/components/presence/presence-provider";
import { PushProvider } from "@/components/push/push-provider";
import { fetchUnreadMessageCount } from "@/lib/chat/query";
import { fetchUnreadNotificationCount } from "@/lib/notifications/query";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

/**
 * Signed-in app shell: wraps BOTH the tabbed screens and the pushed screens
 * (threads, post details, public profiles) with the live unread-notification
 * and chat providers so the tab badges, chat threads, and the app-wide message
 * alert host stay in sync. Server seeds both counts for a correct first paint.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  // Snapshot before awaiting: alerts catch up on messages that arrive after
  // this render but before the Realtime subscription is live.
  const renderedAt = new Date().toISOString();
  let userId: string | null = null;
  let initialUnreadCount = 0;
  let initialChatUnreadCount = 0;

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
        try {
          initialChatUnreadCount = await fetchUnreadMessageCount(supabase);
        } catch {
          // The chat tables may not be migrated yet; the badge starts at 0.
        }
      }
    } catch {
      // Fall through: children still render their own auth redirect.
    }
  }

  return (
    <NotificationsProvider userId={userId} initialUnreadCount={initialUnreadCount}>
      <ChatsProvider userId={userId} initialUnreadCount={initialChatUnreadCount}>
        <PresenceProvider userId={userId}>
          <E2eeProvider userId={userId}>
            <PushProvider userId={userId}>
              {children}
              <ChatAlertHost userId={userId} initialSinceIso={renderedAt} />
            </PushProvider>
          </E2eeProvider>
        </PresenceProvider>
      </ChatsProvider>
    </NotificationsProvider>
  );
}
