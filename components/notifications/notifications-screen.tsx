"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { ScreenHeader } from "@/components/app/screen-header";
import { ChatHeaderButton } from "@/components/chat/chat-header-button";
import { useNotifications } from "@/components/notifications/notifications-provider";
import { ActionButton } from "@/components/ui/action-button";
import { BellIcon, CheckIcon } from "@/components/ui/icons";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { formatPostTime } from "@/lib/feed/time";
import { t, type MessageKey } from "@/lib/i18n";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/notifications/actions";
import { fetchNotificationsPage } from "@/lib/notifications/query";
import type { FeedNotification, NotificationType } from "@/lib/notifications/types";
import { createClient } from "@/lib/supabase/client";

interface NotificationsScreenProps {
  meId: string;
  initialNotifications: FeedNotification[];
  initialHasMore: boolean;
  initialFailed: boolean;
}

interface ToastState {
  id: number;
  message: string;
}

const ACTION_KEYS: Record<NotificationType, MessageKey> = {
  like: "notifications.likeAction",
  comment: "notifications.commentAction",
  reply: "notifications.replyAction",
  follow: "notifications.followAction",
  repost: "notifications.repostAction",
};

function previewFor(item: FeedNotification): string {
  if (item.type === "follow") return "";

  if (item.type === "comment" || item.type === "reply") {
    const comment = item.comment_body?.trim();
    if (comment) return comment;
  }

  const post = item.post_body?.trim();
  if (post) return post;

  if (item.post_media_kind === "video") return t("notifications.videoPreview");
  if (item.post_media_kind === "image") return t("notifications.photoPreview");
  return t("notifications.postPreview");
}

function targetHref(item: FeedNotification): string {
  if (item.type === "follow") {
    return item.username ? `/u/${encodeURIComponent(item.username)}` : "/people";
  }
  return item.post_id ? `/p/${item.post_id}` : "/";
}

function NotificationSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex items-start gap-3 border-b border-border/60 px-4 py-3"
    >
      <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
      <div className="min-w-0 flex-1">
        <div className="h-3.5 w-3/4 rounded-full bg-surface" />
        <div className="mt-2 h-3 w-14 rounded-full bg-surface" />
        <div className="mt-2.5 h-12 w-full rounded-xl bg-surface" />
      </div>
    </div>
  );
}

function NotificationRow({
  item,
  now,
  onOpen,
}: {
  item: FeedNotification;
  now: number;
  onOpen: (item: FeedNotification) => void;
}) {
  const name = item.display_name || item.username || t("app.name");
  const preview = previewFor(item);
  const unread = !item.read_at;

  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      data-notification-id={item.id}
      data-type={item.type}
      data-unread={unread ? "true" : "false"}
      className={cn(
        "press flex w-full items-start gap-3 border-b border-border/60 px-4 py-3 text-left",
        unread ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-surface/50",
      )}
    >
      <Avatar
        username={item.username}
        displayName={name}
        avatarUrl={item.avatar_url}
        size={44}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] leading-snug break-words text-foreground">
          <span className="font-semibold">{name}</span>{" "}
          <span className="text-muted">{t(ACTION_KEYS[item.type])}</span>
        </span>
        <span className="mt-0.5 block text-[12px] leading-snug text-muted">
          {formatPostTime(item.created_at, now)}
        </span>
        {preview ? (
          <span
            data-preview="true"
            className="mt-1.5 line-clamp-2 block rounded-xl bg-surface px-3 py-2 text-[13px] leading-snug break-words whitespace-pre-wrap text-muted"
          >
            {preview}
          </span>
        ) : null}
      </span>
      {unread ? (
        <span className="mt-2 flex shrink-0 items-center">
          <span className="sr-only">{t("notifications.unread")}</span>
          <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full bg-primary" data-unread-dot="true" />
        </span>
      ) : null}
    </button>
  );
}

/**
 * Notifications tab: newest-first inbox with unread highlighting, mark-one /
 * mark-all read (optimistic with rollback), Realtime insertion of new rows,
 * keyset pagination, relative timestamps, and skeleton/error/empty states.
 * Tapping a row marks it read and opens the related post or profile.
 */
export function NotificationsScreen({
  meId,
  initialNotifications,
  initialHasMore,
  initialFailed,
}: NotificationsScreenProps) {
  const router = useRouter();
  const { unreadCount, setUnreadCount, refreshUnread, subscribeNew } = useNotifications();

  const [notifications, setNotifications] = useState<FeedNotification[]>(initialNotifications);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [failed, setFailed] = useState(initialFailed);
  const [retrying, setRetrying] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const loadingMoreRef = useRef(false);
  const markingAllRef = useRef(false);
  const refreshingNewRef = useRef(false);
  const pendingNewRef = useRef(false);
  const syncingRef = useRef(false);
  const syncAgainRef = useRef(false);
  const readsInFlightRef = useRef(0);
  // Bumped by optimistic read changes (row open, mark all) so a background
  // first-page sync that started earlier never overwrites them.
  const optimisticRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Keep relative notification times fresh while the tab is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  // Silently reload the newest page. The router restores this screen from the
  // history entry's cached payload (so read state is stale after visiting a
  // post or profile and coming back), and Realtime updates made while away
  // were missed; this resync catches both without a spinner.
  const syncFirstPage = useCallback(async () => {
    if (syncingRef.current) {
      syncAgainRef.current = true;
      return;
    }
    syncingRef.current = true;
    try {
      do {
        syncAgainRef.current = false;
        // Never race a local list mutation in progress; its own request
        // settles the authoritative state.
        if (
          loadingMoreRef.current ||
          markingAllRef.current ||
          readsInFlightRef.current > 0
        ) {
          break;
        }
        const optimistic = optimisticRef.current;
        try {
          const page = await fetchNotificationsPage(createClient(), null);
          if (!mountedRef.current) return;
          // A newer live insert landed or an optimistic read changed while
          // this was in flight: fetch again or keep the optimistic state.
          if (syncAgainRef.current) continue;
          if (optimistic !== optimisticRef.current) break;
          setNotifications(page.notifications);
          setHasMore(page.hasMore);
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
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFirstPage();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void syncFirstPage();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncFirstPage]);

  // Merge the newest page on a Realtime INSERT (deduping by notification id).
  const refreshNew = useCallback(async () => {
    if (refreshingNewRef.current) {
      pendingNewRef.current = true;
      return;
    }

    refreshingNewRef.current = true;
    try {
      do {
        pendingNewRef.current = false;
        const page = await fetchNotificationsPage(createClient(), null);
        if (!mountedRef.current) return;
        setNotifications((prev) => {
          const seen = new Set(prev.map((item) => item.id));
          const fresh = page.notifications.filter((item) => !seen.has(item.id));
          return fresh.length > 0 ? [...fresh, ...prev] : prev;
        });
        setFailed(false);
        // If a first-page sync is mid-flight it fetched an older snapshot;
        // make it fetch again so the new row is not dropped.
        if (syncingRef.current) syncAgainRef.current = true;
      } while (pendingNewRef.current && mountedRef.current);
    } catch {
      // Keep the current list; the next event or a manual retry will recover.
    } finally {
      refreshingNewRef.current = false;
    }
  }, []);

  useEffect(
    () =>
      subscribeNew(() => {
        void refreshNew();
      }),
    [refreshNew, subscribeNew],
  );

  async function retry() {
    if (retrying) return;
    optimisticRef.current += 1;
    setRetrying(true);
    setFailed(false);
    setLoadMoreFailed(false);
    try {
      const page = await fetchNotificationsPage(createClient(), null);
      if (!mountedRef.current) return;
      optimisticRef.current += 1;
      setNotifications(page.notifications);
      setHasMore(page.hasMore);
    } catch {
      if (mountedRef.current) setFailed(true);
    } finally {
      if (mountedRef.current) setRetrying(false);
    }
  }

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    const last = notifications[notifications.length - 1];
    if (!last) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const page = await fetchNotificationsPage(createClient(), {
        created_at: last.created_at,
        id: last.id,
      });
      if (!mountedRef.current) return;
      setNotifications((prev) => {
        const seen = new Set(prev.map((item) => item.id));
        return [...prev, ...page.notifications.filter((item) => !seen.has(item.id))];
      });
      setHasMore(page.hasMore);
    } catch {
      if (mountedRef.current) setLoadMoreFailed(true);
    } finally {
      loadingMoreRef.current = false;
      if (mountedRef.current) setLoadingMore(false);
    }
  }, [hasMore, notifications]);

  async function handleMarkAllRead() {
    if (markingAllRef.current) return;
    optimisticRef.current += 1;
    markingAllRef.current = true;
    setMarkingAll(true);

    const readAt = new Date().toISOString();
    const unreadIds = new Set(
      notifications.filter((item) => !item.read_at).map((item) => item.id),
    );

    setNotifications((prev) =>
      prev.map((item) => (item.read_at ? item : { ...item, read_at: readAt })),
    );
    setUnreadCount(0);

    try {
      await markAllNotificationsRead(createClient(), meId);
      optimisticRef.current += 1;
    } catch {
      if (!mountedRef.current) return;
      optimisticRef.current += 1;
      setNotifications((prev) =>
        prev.map((item) =>
          unreadIds.has(item.id) ? { ...item, read_at: null } : item,
        ),
      );
      void refreshUnread();
      showToast(t("notifications.markAllError"));
    } finally {
      markingAllRef.current = false;
      if (mountedRef.current) setMarkingAll(false);
    }
  }

  function openNotification(item: FeedNotification) {
    const href = targetHref(item);

    if (!item.read_at) {
      optimisticRef.current += 1;
      readsInFlightRef.current += 1;
      const readAt = new Date().toISOString();
      setNotifications((prev) =>
        prev.map((row) => (row.id === item.id ? { ...row, read_at: readAt } : row)),
      );
      setUnreadCount((count) => Math.max(0, count - 1));

      void markNotificationRead(createClient(), meId, item.id)
        .then(() => {
          optimisticRef.current += 1;
        })
        .catch(() => {
          optimisticRef.current += 1;
          if (!mountedRef.current) return;
          setNotifications((prev) =>
            prev.map((row) => (row.id === item.id ? { ...row, read_at: null } : row)),
          );
          void refreshUnread();
          showToast(t("notifications.markReadError"));
        })
        .finally(() => {
          readsInFlightRef.current = Math.max(0, readsInFlightRef.current - 1);
        });
    }

    router.push(href);
  }

  // Pull-to-refresh: reload the newest notifications page and refresh counts.
  const refreshNotifications = useCallback(async () => {
    try {
      const page = await fetchNotificationsPage(createClient(), null);
      if (!mountedRef.current) return;
      setNotifications(page.notifications);
      setHasMore(page.hasMore);
      setFailed(false);
      setLoadMoreFailed(false);
      setNow(Date.now());
      void refreshUnread();
    } catch {
      if (mountedRef.current) {
        showToast(t("common.refreshError"));
      }
    }
  }, [refreshUnread, showToast]);

  const isEmpty = notifications.length === 0;
  const hasUnread = unreadCount > 0 || notifications.some((item) => !item.read_at);
  const showMarkAll = hasUnread || markingAll;

  return (
    <main className="flex flex-1 flex-col pb-[calc(6rem_+_env(safe-area-inset-bottom))]">
      <PullToRefresh onRefresh={refreshNotifications} />
      <ScreenHeader
        title={t("nav.notifications")}
        right={
          <div className="flex items-center gap-0.5">
            {showMarkAll ? (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll}
                aria-label={
                  markingAll
                    ? t("notifications.markingAllRead")
                    : t("notifications.markAllRead")
                }
                aria-busy={markingAll || undefined}
                className="press inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold text-primary hover:bg-surface disabled:cursor-default disabled:opacity-60"
              >
                {markingAll ? (
                  <span
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
                  />
                ) : (
                  <CheckIcon
                    aria-hidden="true"
                    className="h-5 w-5 min-[430px]:hidden"
                    strokeWidth={2.2}
                  />
                )}
                <span className="hidden min-[430px]:inline">
                  {markingAll
                    ? t("notifications.markingAllRead")
                    : t("notifications.markAllRead")}
                </span>
              </button>
            ) : null}
            <ChatHeaderButton />
          </div>
        }
      />

      {failed && isEmpty ? (
        retrying ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("notifications.loading")}
            </span>
            <NotificationSkeleton />
            <NotificationSkeleton />
            <NotificationSkeleton />
          </div>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
              <BellIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("notifications.loadErrorTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("notifications.loadErrorBody")}
            </p>
            <div className="mt-6 w-full max-w-xs">
              <ActionButton onClick={() => void retry()}>
                {t("feed.retry")}
              </ActionButton>
            </div>
          </section>
        )
      ) : isEmpty ? (
        <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
            <BellIcon className="h-9 w-9" />
          </div>
          <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
            {t("notifications.emptyTitle")}
          </h1>
          <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
            {t("notifications.emptyBody")}
          </p>
        </section>
      ) : (
        <>
          <section aria-label={t("notifications.listAria")} className="flex flex-col">
            {notifications.map((item) => (
              <NotificationRow
                key={item.id}
                item={item}
                now={now}
                onOpen={openNotification}
              />
            ))}
          </section>

          {loadingMore ? (
            <div aria-busy="true">
              <span role="status" className="sr-only">
                {t("notifications.loadingMore")}
              </span>
              <NotificationSkeleton />
              <NotificationSkeleton />
            </div>
          ) : null}

          {loadMoreFailed ? (
            <div className="flex flex-col items-center gap-3 px-8 py-6 text-center">
              <p className="text-sm text-muted">{t("notifications.loadMoreError")}</p>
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
                {t("notifications.loadMore")}
              </button>
            </div>
          ) : null}

          {!hasMore && !loadingMore && !loadMoreFailed ? (
            <p className="py-6 text-center text-[13px] text-muted">
              {t("notifications.end")}
            </p>
          ) : null}
        </>
      )}

      {toast ? <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} /> : null}
    </main>
  );
}
