"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { DeletePostSheet } from "@/components/feed/delete-post-sheet";
import { PostDetail } from "@/components/feed/post-detail";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { RepostSheet } from "@/components/feed/repost-sheet";
import { ShareSheet } from "@/components/feed/share-sheet";
import { RepostCard } from "@/components/profile/repost-card";
import { ActionButton } from "@/components/ui/action-button";
import { RepostIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { fetchUserRepostsPage } from "@/lib/feed/query";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import { usePostActions } from "@/lib/feed/use-post-actions";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface ProfileRepostsProps {
  /** Profile owner whose reposts are listed. */
  author: FeedProfile;
  me: FeedUser;
  /** Only fetch/refresh while the Reposts tab is visible. */
  active: boolean;
}

interface ToastState {
  id: number;
  message: string;
}

/**
 * Reposts tab for a profile: fetches the reposter's rows with the optional
 * quote/description and the original post, refreshes on each tab open,
 * paginates on scroll and reuses the feed's optimistic post actions.
 */
export function ProfileReposts({ author, me, active }: ProfileRepostsProps) {
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  const requestRef = useRef(0);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  const loadFirst = useCallback(
    async (showSkeleton: boolean) => {
      const requestId = ++requestRef.current;
      loadingMoreRef.current = false;
      setLoadingMore(false);
      setLoadMoreFailed(false);
      if (showSkeleton || !loadedRef.current) setStatus("loading");

      try {
        const page = await fetchUserRepostsPage(createClient(), author.id, null);
        if (requestId !== requestRef.current) return;
        setPosts(page.posts);
        setHasMore(page.hasMore);
        loadedRef.current = true;
        setStatus("ready");
      } catch {
        if (requestId !== requestRef.current) return;
        // A quiet refresh keeps the rows already on screen; a first load shows
        // the retry state instead.
        if (showSkeleton || !loadedRef.current) setStatus("error");
      }
    },
    [author.id],
  );

  // First open shows skeleton rows; later opens refresh quietly so new reposts
  // appear without a blank panel.
  useEffect(() => {
    if (!active) return;
    void loadFirst(!loadedRef.current);
  }, [active, loadFirst]);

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
  } = usePostActions({
    me,
    posts,
    setPosts,
    onError: showToast,
    removeOnUnrepost: author.id === me.id,
  });

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || status !== "ready") return;
    const last = posts[posts.length - 1];
    if (!last?.reposted_at) return;

    const requestId = requestRef.current;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const page = await fetchUserRepostsPage(createClient(), author.id, {
        reposted_at: last.reposted_at,
        post_id: last.id,
      });
      if (requestId !== requestRef.current) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((post) => post.id));
        return [...prev, ...page.posts.filter((post) => !seen.has(post.id))];
      });
      setHasMore(page.hasMore);
    } catch {
      if (requestId !== requestRef.current) return;
      setLoadMoreFailed(true);
    } finally {
      if (requestId === requestRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [author.id, hasMore, posts, status]);

  useEffect(() => {
    if (!active || status !== "ready" || !hasMore || loadingMore || loadMoreFailed) {
      return;
    }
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
  }, [active, hasMore, loadMore, loadMoreFailed, loadingMore, status]);

  async function retryFeed() {
    if (retrying) return;
    setRetrying(true);
    await loadFirst(true);
    setRetrying(false);
  }

  const isEmpty = posts.length === 0;
  const isSelf = me.id === author.id;
  const authorName = author.display_name || author.username;

  if (status === "error" && isEmpty) {
    return retrying ? (
      <div aria-busy="true">
        <span role="status" className="sr-only">
          {t("feed.loadingMore")}
        </span>
        <PostSkeleton />
        <PostSkeleton />
        <PostSkeleton />
      </div>
    ) : (
      <section className="flex flex-col items-center px-8 py-14 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-danger/10 text-danger">
          <RepostIcon className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          {t("feed.loadErrorTitle")}
        </h2>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">
          {t("feed.loadErrorBody")}
        </p>
        <div className="mt-5 w-full max-w-xs">
          <ActionButton onClick={retryFeed} loading={retrying} loadingText={t("feed.retrying")}>
            {t("feed.retry")}
          </ActionButton>
        </div>
      </section>
    );
  }

  if (status === "idle" || status === "loading") {
    return (
      <div aria-busy="true">
        <span role="status" className="sr-only">
          {t("feed.loadingMore")}
        </span>
        <PostSkeleton />
        <PostSkeleton />
        <PostSkeleton />
      </div>
    );
  }

  if (isEmpty) {
    return (
      <section className="flex flex-col items-center px-8 py-14 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
          <RepostIcon className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          {t("profile.noRepostsTitle")}
        </h2>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">
          {isSelf
            ? t("profile.noRepostsSelfBody")
            : t("profile.noRepostsOtherBody", { name: authorName })}
        </p>
      </section>
    );
  }

  return (
    <>
      <section
        aria-label={t("profile.repostsAria", { name: authorName })}
        className="flex flex-col"
      >
        {posts.map((post) => (
          <RepostCard
            key={`${post.id}:${post.reposted_at ?? ""}`}
            post={post}
            reposter={author}
            me={me}
            now={now}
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

      <DeletePostSheet post={deletingPost} onClose={closeDelete} onDelete={deletePost} />
      <PostDetail
        post={activeCommentPost}
        me={me}
        likePending={
          activeCommentPost ? pendingLikes.has(activeCommentPost.id) : false
        }
        repostPending={
          activeCommentPost ? pendingReposts.has(activeCommentPost.id) : false
        }
        onToggleLike={toggleLike}
        onToggleRepost={handleRepostClick}
        onShare={openShare}
        onClose={closeComments}
        onAdjustCommentCount={adjustCommentCount}
        shareOpen={Boolean(sharingPost)}
      />
      <RepostSheet post={repostingPost} onClose={closeRepost} onSubmit={submitRepost} />
      <ShareSheet post={sharingPost} onClose={closeShare} onToast={showToast} />

      {toast ? <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} /> : null}
    </>
  );
}
