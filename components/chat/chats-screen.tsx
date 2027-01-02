"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { memo, useCallback, useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ScreenHeader } from "@/components/app/screen-header";
import { useChats } from "@/components/chat/chats-provider";
import { NewChatSheet } from "@/components/chat/new-chat-sheet";
import { useE2ee } from "@/components/e2ee/e2ee-provider";
import { PresenceLabel } from "@/components/presence/presence-label";
import { NotificationButton } from "@/components/push/notification-button";
import { ActionButton } from "@/components/ui/action-button";
import { ChatIcon, PencilIcon } from "@/components/ui/icons";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import { Toast } from "@/components/ui/toast";
import { decryptChatPreview } from "@/lib/chat/e2ee";
import { messagePreviewText } from "@/lib/chat/messages";
import { fetchConversationsPage } from "@/lib/chat/query";
import type { ConversationSummary } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { formatPostTime } from "@/lib/feed/time";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

interface ChatsScreenProps {
  meId: string;
  initialConversations: ConversationSummary[];
  initialHasMore: boolean;
  initialFailed: boolean;
  /** Server render timestamp so relative times agree through hydration. */
  initialNow: number;
}

/** Newest activity first, conversation id descending as the deterministic tiebreak. */
function sortConversations(list: ConversationSummary[]): ConversationSummary[] {
  return list.slice().sort((a, b) => {
    const timeA = Date.parse(a.last_message_at);
    const timeB = Date.parse(b.last_message_at);
    if (Number.isFinite(timeA) && Number.isFinite(timeB) && timeA !== timeB) {
      return timeB - timeA;
    }
    if (a.conversation_id === b.conversation_id) return 0;
    return a.conversation_id < b.conversation_id ? 1 : -1;
  });
}

/** Replace rows present in the fresh newest page and merge any new ones in, keeping older loaded rows. */
function mergeFirstPage(
  existing: ConversationSummary[],
  fresh: ConversationSummary[],
): ConversationSummary[] {
  const byId = new Map(existing.map((row) => [row.conversation_id, row]));
  for (const row of fresh) byId.set(row.conversation_id, row);
  return sortConversations(Array.from(byId.values()));
}

function ConversationRowSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex min-h-[84px] items-center gap-3 border-b border-border/60 px-4 py-3"
    >
      <div className="h-12 w-12 shrink-0 rounded-full bg-surface" />
      <div className="min-w-0 flex-1">
        <div className="h-3.5 w-32 max-w-full rounded-full bg-surface" />
        <div className="mt-2 h-2.5 w-16 rounded-full bg-surface" />
        <div className="mt-2 h-3 w-48 max-w-full rounded-full bg-surface" />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <div className="h-2.5 w-8 rounded-full bg-surface" />
        <div className="h-5 w-5 rounded-full bg-surface" />
      </div>
    </div>
  );
}

interface DecryptedPreviewState {
  body: string;
  epoch: number;
  ok: boolean;
  text: string;
}

const ConversationRow = memo(function ConversationRow({
  item,
  meId,
  now,
  timeZone,
  previewState,
}: {
  item: ConversationSummary;
  meId: string;
  now: number;
  timeZone?: string;
  previewState?: DecryptedPreviewState | null;
}) {
  const isGroup = item.kind === "group";
  const name = isGroup
    ? item.title || t("chats.untitledGroup")
    : item.other_display_name || item.other_username || t("app.name");
  const unread = item.unread_count > 0;
  const decryptedBody = previewState?.body === item.last_message_e2ee_body ? previewState : null;
  const previewBody = item.last_message_encrypted
    ? !item.last_message_e2ee_body
      ? t("chats.encryptedLocked")
      : !decryptedBody
        ? t("chats.decrypting")
        : decryptedBody.ok
          ? messagePreviewText("text", decryptedBody.text) || t("chats.encryptedMessage")
          : t("chats.encryptedLocked")
    : messagePreviewText(item.last_message_kind, item.last_message_preview);
  const preview = previewBody
    ? item.last_message_sender_id === meId
      ? t("chats.youPreview", { preview: previewBody })
      : isGroup
        ? t("chats.senderPreview", {
            sender: item.last_message_sender_name || t("chat.someone"),
            preview: previewBody,
          })
        : previewBody
    : isGroup
      ? t("chats.groupNoMessages", { count: item.member_count })
      : t("chats.noMessages");
  const badgeText = item.unread_count > 99 ? "99+" : String(item.unread_count);

  return (
    <Link
      href={`/chats/${item.conversation_id}`}
      data-conversation-id={item.conversation_id}
      data-conversation-kind={item.kind}
      data-e2ee={item.last_message_encrypted ? "encrypted" : "plain"}
      data-unread-count={item.unread_count}
      aria-label={
        isGroup
          ? unread
            ? t("chats.groupRowUnreadAria", { name, count: item.unread_count })
            : t("chats.groupRowAria", { name })
          : unread
            ? t("chats.rowUnreadAria", { name, count: item.unread_count })
            : t("chats.rowAria", { name })
      }
      className={cn(
        "press flex min-h-[84px] w-full items-center gap-3 border-b border-border/60 px-4 py-3",
        unread ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-surface/50",
      )}
    >
      <Avatar
        username={isGroup ? `group-${item.conversation_id}` : item.other_username}
        displayName={name}
        avatarUrl={isGroup ? item.avatar_url : item.other_avatar_url}
        size={48}
      />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "block truncate text-[15px] text-foreground",
            unread ? "font-bold" : "font-semibold",
          )}
        >
          {name}
        </span>
        {!isGroup ? (
          <span className="mt-1 flex min-h-[13px] items-center">
            <PresenceLabel userId={item.other_user_id} />
          </span>
        ) : null}
        <span
          data-preview="true"
          data-preview-encrypted={item.last_message_encrypted ? "true" : "false"}
          className={cn(
            "mt-0.5 line-clamp-1 block text-[13px] leading-snug break-words",
            unread ? "font-medium text-foreground" : "text-muted",
          )}
        >
          {preview}
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1.5 self-start pt-0.5">
        <span className="text-[11px] leading-none text-muted">
          {formatPostTime(item.last_message_at, now, timeZone)}
        </span>
        {unread ? (
          <span
            data-unread-badge="true"
            aria-hidden="true"
            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] leading-none font-bold text-primary-foreground"
          >
            {badgeText}
          </span>
        ) : null}
      </span>
    </Link>
  );
});

/**
 * Chats tab: newest-activity-first conversations with avatar, last-message
 * preview, relative time and unread badge. Server seeds the first page; a
 * silent resync runs on mount, focus, Realtime chat events and after returning
 * from a thread. Supports keyset "load older" pagination, error/retry, an empty
 * state and the New chat people picker sheet.
 */
export function ChatsScreen({
  meId,
  initialConversations,
  initialHasMore,
  initialFailed,
  initialNow,
}: ChatsScreenProps) {
  const router = useRouter();
  const { subscribe } = useChats();
  const { epoch: e2eeEpoch } = useE2ee();
  // Server and hydration renders format relative times in UTC against the
  // server timestamp; once React is in control they switch to local time.
  const hydrated = useHydrated();
  const displayTimeZone = hydrated ? undefined : "UTC";

  const [conversations, setConversations] = useState<ConversationSummary[]>(initialConversations);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [failed, setFailed] = useState(initialFailed);
  const [retrying, setRetrying] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [now, setNow] = useState(() => initialNow);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [decryptedPreviews, setDecryptedPreviews] = useState<
    Record<string, DecryptedPreviewState>
  >({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Decrypt encrypted last-message envelopes for the visible chat-list rows
  // (server previews are suppressed for E2EE; the body travels for members).
  useEffect(() => {
    let cancelled = false;
    const pending = conversations.filter((item) => {
      if (!item.last_message_encrypted || !item.last_message_e2ee_body) return false;
      const current = decryptedPreviews[item.conversation_id];
      if (!current || current.body !== item.last_message_e2ee_body) return true;
      return !current.ok && current.epoch !== e2eeEpoch;
    });
    if (pending.length === 0) return;
    void (async () => {
      const entries = await Promise.all(
        pending.map(async (item) => {
          const body = item.last_message_e2ee_body;
          if (!body) return null;
          const result = await decryptChatPreview(meId, item.conversation_id, body);
          return [
            item.conversation_id,
            {
              body,
              epoch: e2eeEpoch,
              ok: result.ok,
              text: result.text,
            },
          ] as const;
        }),
      );
      if (cancelled || !mountedRef.current) return;
      const results = entries.filter(
        (entry): entry is NonNullable<(typeof entries)[number]> => entry !== null,
      );
      if (results.length === 0) return;
      setDecryptedPreviews((prev) => ({ ...prev, ...Object.fromEntries(results) }));
    })();
    return () => {
      cancelled = true;
    };
  }, [conversations, decryptedPreviews, e2eeEpoch, meId]);

  const syncingRef = useRef(false);
  const syncAgainRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const loadedExtraRef = useRef(0);

  // Keep relative timestamps fresh while the tab stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Silently refresh the newest page and merge it into whatever is on screen
  // (the router may restore this screen from cached history, and events were
  // missed while the thread or another route was mounted).
  const syncFirstPage = useCallback(async () => {
    if (syncingRef.current) {
      syncAgainRef.current = true;
      return;
    }
    syncingRef.current = true;
    try {
      do {
        syncAgainRef.current = false;
        try {
          const page = await fetchConversationsPage(createClient(), null);
          if (!mountedRef.current) return;
          setConversations((prev) => mergeFirstPage(prev, page.conversations));
          setHasMore((prev) =>
            loadedExtraRef.current > 0 ? (page.hasMore ? prev : false) : page.hasMore,
          );
          setFailed(false);
          setLoadMoreFailed(false);
        } catch {
          // Keep what is on screen; the next event, retry or focus resyncs.
          break;
        }
      } while (syncAgainRef.current && mountedRef.current);
    } finally {
      syncingRef.current = false;
    }
  }, []);

  useEffect(() => {
    void syncFirstPage();
    const unsubscribe = subscribe((event) => {
      if (
        event.kind === "message" ||
        event.kind === "read" ||
        (event.kind === "update" && Boolean(event.conversation_id))
      ) {
        void syncFirstPage();
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFirstPage();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void syncFirstPage();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      unsubscribe();
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [subscribe, syncFirstPage]);

  // Pull-to-refresh: reload the newest conversations page and merge it in.
  async function refreshConversations() {
    try {
      const page = await fetchConversationsPage(createClient(), null);
      if (!mountedRef.current) return;
      setConversations((prev) => mergeFirstPage(prev, page.conversations));
      setHasMore((prev) =>
        loadedExtraRef.current > 0 ? (page.hasMore ? prev : false) : page.hasMore,
      );
      setFailed(false);
      setLoadMoreFailed(false);
      setNow(Date.now());
    } catch {
      if (mountedRef.current) {
        setToast({ id: Date.now(), message: t("common.refreshError") });
      }
    }
  }

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setFailed(false);
    setLoadMoreFailed(false);
    try {
      const page = await fetchConversationsPage(createClient(), null);
      if (!mountedRef.current) return;
      loadedExtraRef.current = 0;
      setConversations(page.conversations);
      setHasMore(page.hasMore);
    } catch {
      if (mountedRef.current) setFailed(true);
    } finally {
      if (mountedRef.current) setRetrying(false);
    }
  }

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    const last = conversations[conversations.length - 1];
    if (!last) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const page = await fetchConversationsPage(createClient(), {
        last_message_at: last.last_message_at,
        id: last.conversation_id,
      });
      if (!mountedRef.current) return;
      loadedExtraRef.current += 1;
      setConversations((prev) => {
        const byId = new Map(prev.map((row) => [row.conversation_id, row]));
        for (const row of page.conversations) {
          if (!byId.has(row.conversation_id)) byId.set(row.conversation_id, row);
        }
        return sortConversations(Array.from(byId.values()));
      });
      setHasMore(page.hasMore);
    } catch {
      if (mountedRef.current) setLoadMoreFailed(true);
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [conversations, hasMore]);

  const isEmpty = conversations.length === 0;
  const showEnd = !hasMore && !loadingMore && !loadMoreFailed;

  return (
    <main className="flex flex-1 flex-col pb-[calc(6rem_+_env(safe-area-inset-bottom))]">
      <PullToRefresh onRefresh={refreshConversations} />
      <ScreenHeader
        title={t("nav.chats")}
        right={
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => setNewChatOpen(true)}
              aria-label={t("chats.newChat")}
              data-new-chat="header"
              className="press flex h-11 w-11 items-center justify-center rounded-full text-foreground hover:bg-surface"
            >
              <PencilIcon className="h-5 w-5" />
            </button>
            <NotificationButton />
          </div>
        }
      />

      {failed && isEmpty ? (
        retrying ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("chats.loading")}
            </span>
            <ConversationRowSkeleton />
            <ConversationRowSkeleton />
            <ConversationRowSkeleton />
            <ConversationRowSkeleton />
          </div>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
              <ChatIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("chats.loadErrorTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("chats.loadErrorBody")}
            </p>
            <div className="mt-6 w-full max-w-xs">
              <ActionButton onClick={() => void retry()}>{t("feed.retry")}</ActionButton>
            </div>
          </section>
        )
      ) : isEmpty ? (
        <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ChatIcon className="h-9 w-9" />
          </div>
          <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
            {t("chats.emptyTitle")}
          </h1>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
            {t("chats.emptyBody")}
          </p>
          <div className="mt-6 w-full max-w-xs">
            <ActionButton
              data-new-chat="empty"
              onClick={() => setNewChatOpen(true)}
            >
              {t("chats.newChat")}
            </ActionButton>
          </div>
        </section>
      ) : (
        <>
          <section aria-label={t("chats.listAria")} className="flex flex-col">
            {conversations.map((item) => (
              <ConversationRow
                key={item.conversation_id}
                item={item}
                meId={meId}
                now={now}
                timeZone={displayTimeZone}
                previewState={decryptedPreviews[item.conversation_id] ?? null}
              />
            ))}
          </section>

          {loadingMore ? (
            <div aria-busy="true">
              <span role="status" className="sr-only">
                {t("chats.loadingMore")}
              </span>
              <ConversationRowSkeleton />
              <ConversationRowSkeleton />
            </div>
          ) : null}

          {loadMoreFailed ? (
            <div className="flex flex-col items-center gap-3 px-8 py-6 text-center">
              <p className="text-sm text-muted">{t("chats.loadMoreError")}</p>
              <button
                type="button"
                onClick={() => {
                  setLoadMoreFailed(false);
                  void loadMore();
                }}
                className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
              >
                {t("feed.retry")}
              </button>
            </div>
          ) : null}

          {hasMore && !loadingMore && !loadMoreFailed ? (
            <div className="flex justify-center px-4 py-4">
              <button
                type="button"
                onClick={() => void loadMore()}
                className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
              >
                {t("chats.loadMore")}
              </button>
            </div>
          ) : null}

          {showEnd ? (
            <p className="py-6 text-center text-[13px] text-muted">{t("chats.end")}</p>
          ) : null}
        </>
      )}

      <NewChatSheet
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onOpenChat={(conversationId) => {
          setNewChatOpen(false);
          router.push(`/chats/${conversationId}`);
        }}
      />

      {toast ? (
        <Toast key={toast.id} message={toast.message} onDismiss={() => setToast(null)} />
      ) : null}
    </main>
  );
}
