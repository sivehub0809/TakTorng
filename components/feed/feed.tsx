"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { ComposerSheet } from "@/components/feed/composer-sheet";
import { DeletePostSheet } from "@/components/feed/delete-post-sheet";
import { FeedHeader, type FeedScope } from "@/components/feed/feed-header";
import { PostDetail } from "@/components/feed/post-detail";
import { PostRow } from "@/components/feed/post-row";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { RepostSheet } from "@/components/feed/repost-sheet";
import { ShareSheet } from "@/components/feed/share-sheet";
import { ActionButton } from "@/components/ui/action-button";
import { PullToRefresh } from "@/components/ui/pull-to-refresh";
import {
  ArrowUpIcon,
  CommentIcon,
  PlusIcon,
  SearchIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { fetchFeedPage } from "@/lib/feed/query";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { usePostActions } from "@/lib/feed/use-post-actions";
import { t } from "@/lib/i18n";
import { fetchFollowingIds } from "@/lib/social/query";
import { createClient } from "@/lib/supabase/client";

interface FeedProps {
  me: FeedUser;
  initialPosts: FeedPost[];
  initialHasMore: boolean;
  initialFailed: boolean;
}

interface ToastState {
  id: number;
  message: string;
}

export function Feed({ me, initialPosts, initialHasMore, initialFailed }: FeedProps) {
  const [posts, setPosts] = useState<FeedPost[]>(initialPosts);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [feedFailed, setFeedFailed] = useState(initialFailed);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [composerOpen, setComposerOpen] = useState(false);
  const [newPostCount, setNewPostCount] = useState(0);
  const [refreshingNew, setRefreshingNew] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [scope, setScope] = useState<FeedScope>("all");
  const [switching, setSwitching] = useState(false);
  const [slideDirection, setSlideDirection] = useState<"left" | "right" | null>(null);

  const sentinelRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  const switchingRef = useRef(false);
  switchingRef.current = switching;
  const loadingMoreRef = useRef(false);
  const refreshingNewRef = useRef(false);
  const seenIdsRef = useRef<Set<string>>(new Set(initialPosts.map((post) => post.id)));
  const scopeRef = useRef<FeedScope>("all");
  const followedIdsRef = useRef<Set<string>>(new Set([me.id]));
  const requestIdRef = useRef(0);

  // Keep relative timestamps fresh while the feed is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    seenIdsRef.current = new Set(posts.map((post) => post.id));
  }, [posts]);

  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);
  const closeComposer = useCallback(() => setComposerOpen(false), []);

  const {
    pendingLikes,
    toggleLike,
    pendingReposts,
    handleRepostClick,
    repostingPost,
    closeRepost,
    submitRepost,
    deletingPost,
    openDelete,
    closeDelete,
    deletePost,
    activeCommentPost,
    openComments,
    closeComments,
    adjustCommentCount,
    sharingPost,
    openShare,
    closeShare,
  } = usePostActions({ me, posts, setPosts, onError: showToast });

  /* ---------------------------------------------------------------------- */
  /* For you / Following switch                                             */
  /* ---------------------------------------------------------------------- */

  const switchScope = useCallback(
    async (next: FeedScope) => {
      if (next === scopeRef.current) return;

      scopeRef.current = next;
      setScope(next);
      setNewPostCount(0);
      setLoadMoreFailed(false);
      setLoadingMore(false);
      loadingMoreRef.current = false;
      setSwitching(true);
      const requestId = ++requestIdRef.current;

      try {
        const supabase = createClient();

        if (next === "following") {
          let ids: Set<string>;
          try {
            ids = await fetchFollowingIds(supabase, me.id);
          } catch {
            ids = new Set();
          }
          if (requestId !== requestIdRef.current) return;
          followedIdsRef.current = new Set([me.id, ...ids]);
        }

        const page = await fetchFeedPage(supabase, null, next === "following");
        if (requestId !== requestIdRef.current) return;

        setPosts(page.posts);
        setHasMore(page.hasMore);
        setFeedFailed(false);
        setLoadMoreFailed(false);
        setSlideDirection(next === "following" ? "right" : "left");
        setSwitching(false);
        window.scrollTo({ top: 0 });
      } catch {
        if (requestId !== requestIdRef.current) return;
        setPosts([]);
        setHasMore(false);
        setFeedFailed(true);
        setSwitching(false);
      }
    },
    [me.id],
  );

  // Pull-to-refresh: reload the first page of the current scope and replace
  // the visible list while keeping scope/tabs responsive.
  const refreshFeed = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    const next = scopeRef.current;
    const followingOnly = next === "following";
    try {
      const supabase = createClient();
      if (followingOnly) {
        let ids: Set<string>;
        try {
          ids = await fetchFollowingIds(supabase, me.id);
        } catch {
          ids = new Set();
        }
        if (requestId !== requestIdRef.current) return;
        followedIdsRef.current = new Set([me.id, ...ids]);
      }
      const page = await fetchFeedPage(supabase, null, followingOnly);
      if (requestId !== requestIdRef.current) return;
      setPosts(page.posts);
      setHasMore(page.hasMore);
      setFeedFailed(false);
      setLoadMoreFailed(false);
      setNewPostCount(0);
      setSwitching(false);
      setNow(Date.now());
    } catch {
      if (requestId !== requestIdRef.current) return;
      setSwitching(false);
      showToast(t("common.refreshError"));
    }
  }, [me.id, showToast]);

  // Swipe left/right across the feed pane to switch For you / Following.
  // Horizontal movement is rendered directly on the pane node (no React
  // re-render per touchmove) and only commits past a 64px threshold.
  useEffect(() => {
    const node = paneRef.current;
    if (!node) return;
    let startX = 0;
    let startY = 0;
    let tracking = false;
    let horizontal = false;
    let dx = 0;

    const reducedMotion = () =>
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const clearInline = () => {
      node.style.transition = "";
      node.style.transform = "";
      node.style.opacity = "";
    };

    const onTouchStart = (event: TouchEvent) => {
      if (switchingRef.current || event.touches.length !== 1) {
        tracking = false;
        return;
      }
      const target = event.target;
      if (target instanceof Element) {
        if (
          target.closest(
            'input, textarea, select, [contenteditable="true"], [data-no-swipe="true"], video, audio',
          )
        ) {
          tracking = false;
          return;
        }
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      tracking = true;
      horizontal = false;
      dx = 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!tracking) return;
      if (event.touches.length !== 1) {
        tracking = false;
        clearInline();
        return;
      }
      const touch = event.touches[0];
      const deltaX = touch.clientX - startX;
      const deltaY = touch.clientY - startY;

      if (!horizontal) {
        if (Math.abs(deltaX) < 8 && Math.abs(deltaY) < 8) return;
        if (Math.abs(deltaY) >= Math.abs(deltaX)) {
          tracking = false;
          return;
        }
        horizontal = true;
        node.style.transition = "none";
      }

      if (event.cancelable) event.preventDefault();
      dx = deltaX;
      const current = scopeRef.current;
      const allowed =
        (deltaX < 0 && current === "all") || (deltaX > 0 && current === "following");
      const resistance = allowed ? 0.32 : 0.08;
      const shift = deltaX * resistance;
      node.style.transform = `translate3d(${shift.toFixed(1)}px, 0, 0)`;
      node.style.opacity = String(Math.max(0.86, 1 - Math.abs(shift) / 900));
    };

    const onTouchEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!horizontal) return;
      horizontal = false;

      const deltaX = dx;
      dx = 0;
      node.style.transition = "none";
      node.style.transform = "";
      node.style.opacity = "";

      const current = scopeRef.current;
      if (deltaX <= -64 && current === "all") {
        void switchScope("following");
        return;
      }
      if (deltaX >= 64 && current === "following") {
        void switchScope("all");
        return;
      }

      if (!reducedMotion()) {
        node.style.transition =
          "transform 160ms cubic-bezier(0.2, 0, 0, 1), opacity 160ms cubic-bezier(0.2, 0, 0, 1)";
        window.setTimeout(() => {
          if (node) {
            node.style.transition = "";
            node.style.transform = "";
            node.style.opacity = "";
          }
        }, 180);
      } else {
        clearInline();
      }
    };

    const onTouchCancel = () => {
      tracking = false;
      horizontal = false;
      dx = 0;
      clearInline();
    };

    node.addEventListener("touchstart", onTouchStart, { passive: true });
    node.addEventListener("touchmove", onTouchMove, { passive: false });
    node.addEventListener("touchend", onTouchEnd, { passive: true });
    node.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      node.removeEventListener("touchstart", onTouchStart);
      node.removeEventListener("touchmove", onTouchMove);
      node.removeEventListener("touchend", onTouchEnd);
      node.removeEventListener("touchcancel", onTouchCancel);
      clearInline();
    };
  }, [switchScope]);

  /* ---------------------------------------------------------------------- */
  /* Realtime: show a "new posts" pill when someone else posts              */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    const supabase = createClient();

    // Supabase JS joins the channel before the session token has reached the
    // Realtime socket on a cold start; an unauthorized join gets 401s for
    // postgres_changes until the next token push. Send the auth token first.
    void (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) await supabase.realtime.setAuth(session.access_token);
      } catch {
        // Fall through: the channel can still subscribe and pick up auth later.
      }
      if (cancelled) return;

      channel = supabase
        .channel(`feed-new-posts-${me.id}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "posts" },
          (payload) => {
            if (cancelled) return;
            const row = payload.new as { id?: string; author_id?: string };
            if (!row?.id || row.author_id === me.id) return;
            if (seenIdsRef.current.has(row.id)) return;
            // In the Following feed only followed authors trigger the pill.
            if (
              scopeRef.current === "following" &&
              (!row.author_id || !followedIdsRef.current.has(row.author_id))
            ) {
              return;
            }
            setNewPostCount((count) => count + 1);
          },
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [me.id]);

  /** Merges everything newer than the current top post, then scrolls to top. */
  async function refreshNewPosts() {
    if (refreshingNewRef.current) return;
    refreshingNewRef.current = true;
    setRefreshingNew(true);
    const requestId = requestIdRef.current;
    const followingOnly = scopeRef.current === "following";

    try {
      const supabase = createClient();
      const existingIds = new Set(posts.map((post) => post.id));
      const isEmptyFeed = posts.length === 0;
      const collected: FeedPost[] = [];
      const collectedIds = new Set<string>();
      let cursor: string | null = null;
      let firstHasMore: boolean | null = null;
      let pages = 0;

      while (pages < 10) {
        const page = await fetchFeedPage(supabase, cursor, followingOnly);
        if (requestId !== requestIdRef.current) return;
        if (firstHasMore === null) firstHasMore = page.hasMore;
        if (page.posts.length === 0) break;

        let overlap = false;
        for (const item of page.posts) {
          if (existingIds.has(item.id)) {
            overlap = true;
            break;
          }
          if (!collectedIds.has(item.id)) {
            collectedIds.add(item.id);
            collected.push(item);
          }
        }
        pages += 1;

        if (isEmptyFeed || overlap || !page.hasMore) break;
        cursor = page.posts[page.posts.length - 1].created_at;
      }

      if (requestId !== requestIdRef.current) return;

      if (isEmptyFeed) {
        setPosts(collected);
        setHasMore(firstHasMore ?? false);
        setFeedFailed(false);
      } else if (collected.length > 0) {
        setPosts((prev) => {
          const seen = new Set(prev.map((post) => post.id));
          const fresh = collected.filter((post) => !seen.has(post.id));
          return fresh.length > 0 ? [...fresh, ...prev] : prev;
        });
      }

      setNewPostCount(0);
      setLoadMoreFailed(false);
      window.scrollTo({ top: 0 });
    } catch {
      if (requestId !== requestIdRef.current) return;
      showToast(t("feed.newPostsError"));
    } finally {
      refreshingNewRef.current = false;
      setRefreshingNew(false);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Cursor pagination + infinite scroll                                    */
  /* ---------------------------------------------------------------------- */

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || feedFailed || switching) return;

    const requestId = requestIdRef.current;
    const followingOnly = scopeRef.current === "following";
    const cursor = posts.length > 0 ? posts[posts.length - 1].created_at : null;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const supabase = createClient();
      const page = await fetchFeedPage(supabase, cursor, followingOnly);
      if (requestId !== requestIdRef.current) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((post) => post.id));
        return [...prev, ...page.posts.filter((post) => !seen.has(post.id))];
      });
      setHasMore(page.hasMore);
    } catch {
      if (requestId !== requestIdRef.current) return;
      setLoadMoreFailed(true);
    } finally {
      if (requestId === requestIdRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [feedFailed, hasMore, posts, switching]);

  // Re-created whenever a page finishes so the observer re-checks whether the
  // sentinel is still within range (short first pages keep loading).
  useEffect(() => {
    if (switching || feedFailed || !hasMore || loadingMore || loadMoreFailed) return;
    const node = sentinelRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [feedFailed, hasMore, loadMore, loadMoreFailed, loadingMore, switching]);

  async function retryFeed() {
    if (retrying) return;
    setRetrying(true);
    const requestId = requestIdRef.current;
    const followingOnly = scopeRef.current === "following";
    try {
      const supabase = createClient();
      const page = await fetchFeedPage(supabase, null, followingOnly);
      if (requestId !== requestIdRef.current) return;
      setPosts(page.posts);
      setHasMore(page.hasMore);
      setLoadMoreFailed(false);
      setFeedFailed(false);
      setNewPostCount(0);
    } catch {
      // Stay on the error state so Retry remains available.
    } finally {
      setRetrying(false);
    }
  }

  function handleCreated(post: FeedPost) {
    setFeedFailed(false);
    setPosts((prev) => [post, ...prev]);
    setComposerOpen(false);
    setNow(Date.now());
    window.scrollTo({ top: 0 });
  }

  const isEmpty = posts.length === 0;

  return (
    <main className="flex flex-1 flex-col pb-[calc(10.5rem_+_env(safe-area-inset-bottom))]">
      <PullToRefresh onRefresh={refreshFeed} />
      <FeedHeader me={me} scope={scope} onScopeChange={(next) => void switchScope(next)} />

      {newPostCount > 0 ? (
        <div className="pointer-events-none fixed top-[calc(7.25rem+0.5rem)] left-1/2 z-30 flex w-full max-w-md -translate-x-1/2 justify-center px-4">
          <button
            type="button"
            onClick={() => void refreshNewPosts()}
            disabled={refreshingNew}
            aria-busy={refreshingNew || undefined}
            className="pill-in press pointer-events-auto inline-flex h-11 items-center gap-1.5 rounded-full glass-primary px-4 text-sm font-semibold text-primary-foreground disabled:cursor-default disabled:opacity-80"
          >
            <ArrowUpIcon className="h-4 w-4" />
            {refreshingNew
              ? t("feed.loadingNewPosts")
              : newPostCount === 1
                ? t("feed.oneNewPost")
                : t("feed.newPosts", { count: newPostCount })}
          </button>
        </div>
      ) : null}

      <div
        ref={paneRef}
        id="feed-panel"
        role="tabpanel"
        aria-labelledby={`feed-tab-${scope}`}
        data-direction={slideDirection ?? undefined}
        onAnimationEnd={() => setSlideDirection(null)}
        className="feed-pane flex flex-1 flex-col"
      >
      {switching ? (
        <div aria-busy="true">
          <span role="status" className="sr-only">
            {t("feed.loadingMore")}
          </span>
          <PostSkeleton />
          <PostSkeleton />
          <PostSkeleton />
        </div>
      ) : feedFailed && isEmpty ? (
        retrying ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("feed.loadingMore")}
            </span>
            <PostSkeleton />
            <PostSkeleton />
            <PostSkeleton />
          </div>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-danger/10 text-danger">
              <CommentIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("feed.loadErrorTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("feed.loadErrorBody")}
            </p>
            <div className="mt-6 w-full max-w-xs">
              <ActionButton onClick={retryFeed}>{t("feed.retry")}</ActionButton>
            </div>
          </section>
        )
      ) : isEmpty ? (
        scope === "following" ? (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
              <UsersIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("feed.followingEmptyTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("feed.followingEmptyBody")}
            </p>
            <Link
              href="/search"
              className="press mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full glass-primary px-6 text-base font-semibold text-primary-foreground"
            >
              <SearchIcon className="h-5 w-5" />
              {t("feed.findPeople")}
            </Link>
          </section>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
              <CommentIcon className="h-9 w-9" />
            </div>
            <h1 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("feed.emptyTitle")}
            </h1>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("feed.emptyBody")}
            </p>
            <button
              type="button"
              onClick={() => setComposerOpen(true)}
              className="press mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full glass-primary px-6 text-base font-semibold text-primary-foreground"
            >
              <PlusIcon className="h-5 w-5" strokeWidth={2.2} />
              {t("feed.writePost")}
            </button>
          </section>
        )
      ) : (
        <>
          <section aria-label={t("nav.feed")} className="flex flex-col">
            {posts.map((post) => (
              <PostRow
                key={post.id}
                post={post}
                now={now}
                isMe={post.author_id === me.id}
                likePending={pendingLikes.has(post.id)}
                repostPending={pendingReposts.has(post.id)}
                onToggleLike={toggleLike}
                onToggleRepost={handleRepostClick}
                onOpenComments={openComments}
                onShare={openShare}
                onMore={openDelete}
              />
            ))}
          </section>

          {loadingMore ? (
            <div aria-busy="true">
              <span role="status" className="sr-only">
                {t("feed.loadingMore")}
              </span>
              <PostSkeleton />
              <PostSkeleton />
              <PostSkeleton />
            </div>
          ) : null}

          {loadMoreFailed ? (
            <div className="flex flex-col items-center gap-3 px-8 py-6 text-center">
              <p className="text-sm text-muted">{t("feed.loadMoreError")}</p>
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
            <div ref={sentinelRef} aria-hidden="true" className="h-px w-full" />
          ) : null}

          {!hasMore && !loadingMore && !loadMoreFailed ? (
            <p className="py-6 text-center text-[13px] text-muted">{t("feed.end")}</p>
          ) : null}
        </>
      )}
      </div>

      {/* Floating "+" composer button (56px, springy press) */}
      <div className="pointer-events-none fixed bottom-[calc(5.5rem_+_env(safe-area-inset-bottom))] left-1/2 z-30 flex w-full max-w-md -translate-x-1/2 justify-end px-4">
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          aria-label={t("feed.writePost")}
          className="spring-press glass-fab pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full text-primary-foreground"
        >
          <PlusIcon className="h-7 w-7" strokeWidth={2.2} />
        </button>
      </div>

      <ComposerSheet open={composerOpen} me={me} onClose={closeComposer} onCreated={handleCreated} />
      <DeletePostSheet post={deletingPost} onClose={closeDelete} onDelete={deletePost} />
      <PostDetail
        post={activeCommentPost}
        me={me}
        likePending={activeCommentPost ? pendingLikes.has(activeCommentPost.id) : false}
        repostPending={activeCommentPost ? pendingReposts.has(activeCommentPost.id) : false}
        onToggleLike={toggleLike}
        onToggleRepost={handleRepostClick}
        onShare={openShare}
        onClose={closeComments}
        onAdjustCommentCount={adjustCommentCount}
        shareOpen={Boolean(sharingPost)}
      />
      <RepostSheet post={repostingPost} onClose={closeRepost} onSubmit={submitRepost} />
      <ShareSheet post={sharingPost} onClose={closeShare} onToast={showToast} />

      {toast ? (
        <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} aboveFab />
      ) : null}
    </main>
  );
}
