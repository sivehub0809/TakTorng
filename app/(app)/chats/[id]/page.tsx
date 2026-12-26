import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { ChatThreadScreen } from "@/components/chat/chat-thread-screen";
import { fetchConversationHeader, fetchMessagesPage } from "@/lib/chat/query";
import type { ChatMessage } from "@/lib/chat/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.chat") };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Pushed 1:1 chat thread (/chats/[id]): server-loads the header (other member +
 * their read cursor) and the newest page of messages. Malformed ids and
 * conversations the signed-in user is not a member of show not-found.
 */
export default async function ChatThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!isSupabaseConfigured()) return null;

  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  if (!UUID_RE.test(id)) notFound();

  const header = await fetchConversationHeader(supabase, id);
  if (!header) notFound();

  let initialMessages: ChatMessage[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchMessagesPage(supabase, id, null);
    // The RPC returns newest first; the thread renders oldest first.
    initialMessages = page.messages.slice().reverse();
    initialHasMore = page.hasMore;
  } catch {
    // The thread shows an error state with a working Retry button.
    initialFailed = true;
  }

  return (
    <ChatThreadScreen
      meId={user.id}
      conversationId={header.conversation_id}
      otherUser={{
        id: header.other_user_id,
        username: header.other_username,
        display_name: header.other_display_name,
        avatar_url: header.other_avatar_url,
      }}
      initialOtherLastReadSeq={header.other_last_read_seq}
      initialMessages={initialMessages}
      initialHasMore={initialHasMore}
      initialFailed={initialFailed}
      initialNow={Date.now()}
    />
  );
}
