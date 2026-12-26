import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ChatsScreen } from "@/components/chat/chats-screen";
import { fetchConversationsPage } from "@/lib/chat/query";
import type { ConversationSummary } from "@/lib/chat/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.chats") };

/** Chats tab: server-loads the first (newest-activity) page of conversations. */
export default async function ChatsPage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  let initialConversations: ConversationSummary[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchConversationsPage(supabase, null);
    initialConversations = page.conversations;
    initialHasMore = page.hasMore;
  } catch {
    // The client shows an error state with a working Retry button.
    initialFailed = true;
  }

  return (
    <ChatsScreen
      meId={user.id}
      initialConversations={initialConversations}
      initialHasMore={initialHasMore}
      initialFailed={initialFailed}
      initialNow={Date.now()}
    />
  );
}
