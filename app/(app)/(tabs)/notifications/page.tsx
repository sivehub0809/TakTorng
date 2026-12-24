import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { NotificationsScreen } from "@/components/notifications/notifications-screen";
import { fetchNotificationsPage } from "@/lib/notifications/query";
import type { FeedNotification } from "@/lib/notifications/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.notifications") };

/** Notifications tab: server-loads the first inbox page for the signed-in user. */
export default async function NotificationsPage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  let initialNotifications: FeedNotification[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchNotificationsPage(supabase, null);
    initialNotifications = page.notifications;
    initialHasMore = page.hasMore;
  } catch {
    // The client shows an error state with a working Retry button.
    initialFailed = true;
  }

  return (
    <NotificationsScreen
      meId={user.id}
      initialNotifications={initialNotifications}
      initialHasMore={initialHasMore}
      initialFailed={initialFailed}
    />
  );
}
