"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { ComposerSheet } from "@/components/feed/composer-sheet";
import { DeletePostSheet } from "@/components/feed/delete-post-sheet";
import { FeedHeader } from "@/components/feed/feed-header";
import { PostRow } from "@/components/feed/post-row";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { ActionButton } from "@/components/ui/action-button";
import { CommentIcon, PlusIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { POST_IMAGES_BUCKET } from "@/lib/feed/constants";
import { fetchFeedPage } from "@/lib/feed/query";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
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
  const [pendingLikes, setPendingLikes] = useState<Set<string>>(() => new Set());
  const [composerOpen, setComposerOpen] = useState(false);
  const [deletingPost, setDeletingPost] = useState<FeedPost | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);

  // Keep relative timestamps fresh while the feed is open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);
  const closeComposer = useCallback(() => setComposerOpen(false), []);
  const closeDeleteSheet = useCallback(() => setDeletingPost(null), []);

  function showToast(message: string) {
    setToast({ id: Date.now(), message });
  }

  /* ---------------------------------------------------------------------- */
  /* Cursor pagination + infinite scroll                                    */
  /* ---------------------------------------------------------------------- */

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || feedFailed) return;

    const cursor = posts.length > 0 ? posts[posts.length - 1].created_at : null;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const supabase = createClient();
      const page = await fetchFeedPage(supabase, cursor);
      setPosts((prev) => {
        const seen = new Set(prev.map((post) => post.id));
        return [...prev, ...page.posts.filter((post) => !seen.has(post.id))];
      });
      setHasMore(page.hasMore);
    } catch {
      setLoadMoreFailed(true);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [feedFailed, hasMore, posts]);

  // Re-created whenever a page finishes so the observer re-checks whether the
  // sentinel is still within range (short first pages keep loading).
  useEffect(() => {
    if (feedFailed || !hasMore || loadingMore || loadMoreFailed) return;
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
  }, [feedFailed, hasMore, loadMore, loadMoreFailed, loadingMore]);

  async function retryFeed() {
    if (retrying) return;
    setRetrying(true);
    try {
      const supabase = createClient();
      const page = await fetchFeedPage(supabase, null);
      setPosts(page.posts);
      setHasMore(page.hasMore);
      setLoadMoreFailed(false);
      setFeedFailed(false);
    } catch {
      // Stay on the error state so Retry remains available.
    } finally {
      setRetrying(false);
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Likes: optimistic toggle with rollback + toast on failure             */
  /* ---------------------------------------------------------------------- */

  async function toggleLike(postId: string) {
    if (pendingLikes.has(postId)) return;
    const target = posts.find((post) => post.id === postId);
    if (!target) return;

    const nextLiked = !target.liked_by_me;
    const previousLiked = target.liked_by_me;
    const previousCount = target.like_count;

    setPendingLikes((prev) => new Set(prev).add(postId));
    setPosts((prev) =>
      prev.map((post) =>
        post.id === postId
          ? {
              ...post,
              liked_by_me: nextLiked,
              like_count: Math.max(0, post.like_count + (nextLiked ? 1 : -1)),
            }
          : post,
      ),
    );

    try {
      const supabase = createClient();
      if (nextLiked) {
        const { error } = await supabase
          .from("likes")
          .insert({ post_id: postId, user_id: me.id });
        // 23505 = already liked in another tab; the end state is the same.
        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase
          .from("likes")
          .delete()
          .eq("post_id", postId)
          .eq("user_id", me.id);
        if (error) throw error;
      }
    } catch {
      setPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? { ...post, liked_by_me: previousLiked, like_count: previousCount }
            : post,
        ),
      );
      showToast(t("post.likeError"));
    } finally {
      setPendingLikes((prev) => {
        const next = new Set(prev);
        next.delete(postId);
        return next;
      });
    }
  }

  /* ---------------------------------------------------------------------- */
  /* Delete my post: optimistic removal, restored at its old index on error */
  /* ---------------------------------------------------------------------- */

  async function deletePost(post: FeedPost): Promise<boolean> {
    const index = posts.findIndex((item) => item.id === post.id);
    setPosts((prev) => prev.filter((item) => item.id !== post.id));

    try {
      const supabase = createClient();
      const { data, error } = await supabase
        .from("posts")
        .delete()
        .eq("id", post.id)
        .eq("author_id", me.id)
        .select("id");
      if (error) throw error;
      // RLS filters rows silently; an empty result means nothing was deleted.
      if (!data || data.length === 0) throw new Error("Post was not deleted");

      // Remove the stored image after the row is gone. Supabase Storage files
      // are deleted through the Storage API, never by deleting SQL rows.
      if (post.image_path) {
        try {
          await supabase.storage.from(POST_IMAGES_BUCKET).remove([post.image_path]);
        } catch {
          // The post is gone; a leftover file can only sit in my own folder.
        }
      }
      return true;
    } catch {
      setPosts((prev) => {
        if (prev.some((item) => item.id === post.id)) return prev;
        const next = [...prev];
        next.splice(Math.max(0, Math.min(index, next.length)), 0, post);
        return next;
      });
      return false;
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
    <main className="flex flex-1 flex-col pb-[calc(10rem_+_env(safe-area-inset-bottom))]">
      <FeedHeader me={me} />

      {feedFailed && isEmpty ? (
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
            className="press mt-6 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground hover:bg-primary-hover"
          >
            <PlusIcon className="h-5 w-5" strokeWidth={2.2} />
            {t("feed.writePost")}
          </button>
        </section>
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
                onToggleLike={toggleLike}
                onMore={setDeletingPost}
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
                className="press inline-flex h-11 items-center justify-center rounded-full border border-border px-5 text-sm font-medium text-foreground hover:bg-surface"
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

      {/* Floating "+" composer button (56px, springy press) */}
      <div className="pointer-events-none fixed bottom-[calc(76px_+_env(safe-area-inset-bottom))] left-1/2 z-30 flex w-full max-w-md -translate-x-1/2 justify-end px-4">
        <button
          type="button"
          onClick={() => setComposerOpen(true)}
          aria-label={t("feed.writePost")}
          className="spring-press pointer-events-auto flex h-14 w-14 items-center justify-center rounded-full bg-primary text-primary-foreground hover:bg-primary-hover"
        >
          <PlusIcon className="h-7 w-7" strokeWidth={2.2} />
        </button>
      </div>

      <ComposerSheet open={composerOpen} me={me} onClose={closeComposer} onCreated={handleCreated} />
      <DeletePostSheet post={deletingPost} onClose={closeDeleteSheet} onDelete={deletePost} />

      {toast ? <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} /> : null}
    </main>
  );
}
