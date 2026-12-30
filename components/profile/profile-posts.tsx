"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { DeletePostSheet } from "@/components/feed/delete-post-sheet";
import { PostDetail } from "@/components/feed/post-detail";
import { PostRow } from "@/components/feed/post-row";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { RepostSheet } from "@/components/feed/repost-sheet";
import { ShareSheet } from "@/components/feed/share-sheet";
import { ActionButton } from "@/components/ui/action-button";
import { CommentIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { fetchUserPostsPage } from "@/lib/feed/query";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import { usePostActions } from "@/lib/feed/use-post-actions";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface ProfilePostsProps {
  /** Current profile of the author (live-updated after editing my profile). */
  author: FeedProfile;
  me: FeedUser;
  initialPosts: FeedPost[];
  initialHasMore: boolean;
  initialFailed: boolean;
}

interface ToastState {
  id: number;
  message: string;
}

function withAuthor(post: FeedPost, author: FeedProfile): FeedPost {
  if (post.author_id !== author.id) return post;
  return {
    ...post,
    username: author.username,
    display_name: author.display_name,
    avatar_url: author.avatar_url,
  };
}

/**
 * Posts list for a profile screen: cursor pagination, optimistic likes,
 * comments screen and delete-own-post, all shared with the feed's behaviour.
 */
export function ProfilePosts({
  author,
  me,
  initialPosts,
  initialHasMore,
  initialFailed,
}: ProfilePostsProps) {
  const [posts, setPosts] = useState<FeedPost[]>(initialPosts);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [feedFailed, setFeedFailed] = useState(initialFailed);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const sentinelRef = useRef<HTMLDivElement>(null);
  const loadingMoreRef = useRef(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);
  const showToast = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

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

  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore || feedFailed) return;

    const cursor = posts.length > 0 ? posts[posts.length - 1].created_at : null;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);

    try {
      const supabase = createClient();
      const page = await fetchUserPostsPage(supabase, author, me.id, cursor);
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
  }, [author, feedFailed, hasMore, me.id, posts]);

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
      const page = await fetchUserPostsPage(supabase, author, me.id, null);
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

  const isEmpty = posts.length === 0;
  const isSelf = me.id === author.id;
  const authorName = author.display_name || author.username;

  if (feedFailed && isEmpty) {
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
          <CommentIcon className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          {t("feed.loadErrorTitle")}
        </h2>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">
          {t("feed.loadErrorBody")}
        </p>
        <div className="mt-5 w-full max-w-xs">
          <ActionButton onClick={retryFeed}>{t("feed.retry")}</ActionButton>
        </div>
      </section>
    );
  }

  if (isEmpty) {
    return (
      <section className="flex flex-col items-center px-8 py-14 text-center">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
          <CommentIcon className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
          {t("profile.noPostsTitle")}
        </h2>
        <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">
          {isSelf
            ? t("profile.noPostsSelfBody")
            : t("profile.noPostsOtherBody", { name: authorName })}
        </p>
      </section>
    );
  }

  return (
    <>
      <section aria-label={t("profile.postsAria", { name: authorName })} className="flex flex-col">
        {posts.map((rawPost) => {
          const post = withAuthor(rawPost, author);
          return (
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
          );
        })}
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
        post={activeCommentPost ? withAuthor(activeCommentPost, author) : null}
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
