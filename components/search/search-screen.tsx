"use client";

import Link from "next/link";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { Avatar } from "@/components/app/avatar";
import { ScreenHeader } from "@/components/app/screen-header";
import { ChatEntryButton } from "@/components/chat/chat-entry-button";
import { ChatHeaderButton } from "@/components/chat/chat-header-button";
import { DeletePostSheet } from "@/components/feed/delete-post-sheet";
import { PostDetail } from "@/components/feed/post-detail";
import { PostRow } from "@/components/feed/post-row";
import { PostSkeleton } from "@/components/feed/post-skeleton";
import { RepostSheet } from "@/components/feed/repost-sheet";
import { ShareSheet } from "@/components/feed/share-sheet";
import { NotificationButton } from "@/components/push/notification-button";
import { FollowButton } from "@/components/social/follow-button";
import { ActionButton } from "@/components/ui/action-button";
import { SearchIcon, UsersIcon, XIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { searchPostsPage } from "@/lib/feed/query";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { usePostActions } from "@/lib/feed/use-post-actions";
import { t } from "@/lib/i18n";
import { searchPeople } from "@/lib/social/query";
import type { SocialUser } from "@/lib/social/types";
import { createClient } from "@/lib/supabase/client";

interface SearchScreenProps {
  me: FeedUser;
  initialSuggested: SocialUser[];
  initialSuggestedFailed: boolean;
}

type SearchTab = "people" | "posts";

interface ToastState {
  id: number;
  message: string;
}

function PeopleSkeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <div
          key={index}
          className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3"
        >
          <div className="h-11 w-11 shrink-0 rounded-full bg-surface" />
          <div className="min-w-0 flex-1">
            <div className="h-3.5 w-28 rounded-full bg-surface" />
            <div className="mt-2 h-3 w-20 rounded-full bg-surface" />
          </div>
          <div className="h-11 w-24 shrink-0 rounded-full bg-surface" />
        </div>
      ))}
    </div>
  );
}

function EmptyState({
  title,
  body,
  icon,
}: {
  title: string;
  body: string;
  icon: "people" | "search";
}) {
  const Icon = icon === "people" ? UsersIcon : SearchIcon;
  return (
    <section className="flex flex-col items-center px-8 py-14 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Icon className="h-7 w-7" />
      </div>
      <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">{title}</h2>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">{body}</p>
    </section>
  );
}

function SearchError({
  onRetry,
  retrying,
}: {
  onRetry: () => void;
  retrying: boolean;
}) {
  return (
    <section className="flex flex-col items-center px-8 py-14 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-danger/10 text-danger">
        <SearchIcon className="h-7 w-7" />
      </div>
      <h2 className="mt-4 text-lg font-bold tracking-tight text-foreground">
        {t("search.loadErrorTitle")}
      </h2>
      <p className="mt-2 max-w-xs text-sm leading-relaxed text-muted">
        {t("search.loadErrorBody")}
      </p>
      <div className="mt-5 w-full max-w-xs">
        <ActionButton onClick={onRetry} loading={retrying} loadingText={t("feed.retrying")}>
          {t("feed.retry")}
        </ActionButton>
      </div>
    </section>
  );
}

function SearchPersonRow({
  user,
  meId,
  onFollowChange,
}: {
  user: SocialUser;
  meId: string;
  onFollowChange: (following: boolean) => void;
}) {
  const name = user.display_name || user.username;
  return (
    <div className="flex min-h-16 items-center gap-3 border-b border-border/60 px-4 py-3">
      <Link
        href={`/u/${user.username}`}
        className="press flex min-w-0 flex-1 items-center gap-3"
      >
        <Avatar
          username={user.username}
          displayName={name}
          avatarUrl={user.avatar_url}
          size={44}
        />
        <div className="min-w-0 flex-1">
          <span className="block truncate text-[15px] font-semibold text-foreground">
            {name}
          </span>
          <p className="truncate text-[13px] leading-snug text-muted">
            {t("post.handle", { username: user.username })}
            <span aria-hidden="true"> · </span>
            {user.followerCount === 1
              ? t("social.followerCount", { count: 1 })
              : t("social.followersCount", { count: user.followerCount })}
          </p>
          {user.bio ? (
            <p className="mt-0.5 line-clamp-1 text-[13px] leading-snug text-muted">
              {user.bio}
            </p>
          ) : null}
        </div>
      </Link>
      {user.id === meId ? null : (
        <ChatEntryButton targetId={user.id} targetName={name} />
      )}
      <FollowButton
        meId={meId}
        targetId={user.id}
        displayName={name}
        initialFollowing={user.isFollowing}
        size="sm"
        onChange={onFollowChange}
      />
    </div>
  );
}

/**
 * Search tab: debounced search across people and posts. People results and
 * suggested people carry optimistic Follow buttons; post results reuse the
 * feed row with likes, comments and delete-own-post. Initial suggestions are
 * server-rendered; both tabs have loading, error/retry and empty states.
 */
export function SearchScreen({ me, initialSuggested, initialSuggestedFailed }: SearchScreenProps) {
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [tab, setTab] = useState<SearchTab>("people");

  const [suggested, setSuggested] = useState<SocialUser[]>(initialSuggested);
  const [suggestedFailed, setSuggestedFailed] = useState(initialSuggestedFailed);
  const [suggestedLoading, setSuggestedLoading] = useState(false);

  const [people, setPeople] = useState<SocialUser[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleFailed, setPeopleFailed] = useState(false);

  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsFailed, setPostsFailed] = useState(false);
  const [postsHasMore, setPostsHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);

  const [toast, setToast] = useState<ToastState | null>(null);
  const [now, setNow] = useState(() => Date.now());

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

  // Keep a person's row in sync after an optimistic follow/unfollow (and any
  // rollback), including the follower count shown under their handle.
  function syncFollowState(
    setter: Dispatch<SetStateAction<SocialUser[]>>,
    id: string,
    following: boolean,
  ) {
    setter((prev) =>
      prev.map((user) =>
        user.id === id
          ? {
              ...user,
              isFollowing: following,
              followerCount: Math.max(0, user.followerCount + (following ? 1 : -1)),
            }
          : user,
      ),
    );
  }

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

  // Debounce typing (300ms); clearing the field applies immediately.
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      setDebouncedQuery("");
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  // Run the active search whenever the debounced query or tab changes.
  useEffect(() => {
    requestRef.current += 1;
    const requestId = requestRef.current;
    loadingMoreRef.current = false;
    setLoadingMore(false);
    setLoadMoreFailed(false);

    if (debouncedQuery === "") {
      setPeople([]);
      setPeopleFailed(false);
      setPeopleLoading(false);
      setPosts([]);
      setPostsFailed(false);
      setPostsLoading(false);
      setPostsHasMore(false);
      return;
    }

    if (tab === "people") {
      setPeople([]);
      setPeopleFailed(false);
      setPeopleLoading(true);
      setPostsLoading(false);
      setPostsFailed(false);

      void (async () => {
        try {
          const supabase = createClient();
          const rows = await searchPeople(supabase, debouncedQuery);
          if (requestId !== requestRef.current) return;
          setPeople(rows);
        } catch {
          if (requestId !== requestRef.current) return;
          setPeopleFailed(true);
        } finally {
          if (requestId === requestRef.current) setPeopleLoading(false);
        }
      })();
      return;
    }

    setPosts([]);
    setPostsFailed(false);
    setPostsHasMore(false);
    setPostsLoading(true);
    setPeopleLoading(false);
    setPeopleFailed(false);

    void (async () => {
      try {
        const supabase = createClient();
        const page = await searchPostsPage(supabase, debouncedQuery, null);
        if (requestId !== requestRef.current) return;
        setPosts(page.posts);
        setPostsHasMore(page.hasMore);
      } catch {
        if (requestId !== requestRef.current) return;
        setPostsFailed(true);
      } finally {
        if (requestId === requestRef.current) setPostsLoading(false);
      }
    })();
  }, [debouncedQuery, tab]);

  async function retrySuggested() {
    if (suggestedLoading) return;
    setSuggestedLoading(true);
    setSuggestedFailed(false);
    try {
      const supabase = createClient();
      const rows = await searchPeople(supabase, "");
      setSuggested(rows);
    } catch {
      setSuggestedFailed(true);
    } finally {
      setSuggestedLoading(false);
    }
  }

  async function retryPeople() {
    if (peopleLoading) return;
    const requestId = ++requestRef.current;
    setPeopleLoading(true);
    setPeopleFailed(false);
    setPeople([]);
    try {
      const supabase = createClient();
      const rows = await searchPeople(supabase, debouncedQuery);
      if (requestId !== requestRef.current) return;
      setPeople(rows);
    } catch {
      if (requestId !== requestRef.current) return;
      setPeopleFailed(true);
    } finally {
      if (requestId === requestRef.current) setPeopleLoading(false);
    }
  }

  async function retryPosts() {
    if (postsLoading) return;
    const requestId = ++requestRef.current;
    setPostsLoading(true);
    setPostsFailed(false);
    setPosts([]);
    setPostsHasMore(false);
    setLoadMoreFailed(false);
    try {
      const supabase = createClient();
      const page = await searchPostsPage(supabase, debouncedQuery, null);
      if (requestId !== requestRef.current) return;
      setPosts(page.posts);
      setPostsHasMore(page.hasMore);
    } catch {
      if (requestId !== requestRef.current) return;
      setPostsFailed(true);
    } finally {
      if (requestId === requestRef.current) setPostsLoading(false);
    }
  }

  async function loadMorePosts() {
    if (loadingMoreRef.current || !postsHasMore || postsLoading) return;
    const requestId = requestRef.current;
    const cursor = posts.length > 0 ? posts[posts.length - 1].created_at : null;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const supabase = createClient();
      const page = await searchPostsPage(supabase, debouncedQuery, cursor);
      if (requestId !== requestRef.current) return;
      setPosts((prev) => {
        const seen = new Set(prev.map((post) => post.id));
        return [...prev, ...page.posts.filter((post) => !seen.has(post.id))];
      });
      setPostsHasMore(page.hasMore);
    } catch {
      if (requestId !== requestRef.current) return;
      setLoadMoreFailed(true);
    } finally {
      if (requestId === requestRef.current) {
        loadingMoreRef.current = false;
        setLoadingMore(false);
      }
    }
  }

  const showInitial = debouncedQuery === "";

  return (
    <main className="flex flex-1 flex-col pb-[calc(6rem_+_env(safe-area-inset-bottom))]">
      <ScreenHeader
        title={t("nav.search")}
        right={
          <div className="flex items-center gap-0.5">
            <NotificationButton />
            <ChatHeaderButton />
          </div>
        }
      />

      <div className="glass-bar sticky top-14 z-10 border-b px-4 pt-3 pb-3">
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-muted" />
          <input
            id="search-input"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("search.placeholder")}
            aria-label={t("search.placeholder")}
            autoComplete="off"
            enterKeyHint="search"
            className="glass-field h-12 w-full rounded-full border pr-12 pl-11 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("search.clear")}
              className="press absolute top-1/2 right-1 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:text-foreground"
            >
              <XIcon className="h-5 w-5" />
            </button>
          ) : null}
        </div>

        <div
          role="tablist"
          aria-label={t("search.tabsLabel")}
          className="glass-segment mt-3 grid grid-cols-2 gap-1 rounded-full p-1"
        >
          {(["people", "posts"] as const).map((value) => {
            const active = tab === value;
            return (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(value)}
                className={cn(
                  "press inline-flex h-11 items-center justify-center rounded-full px-3 text-sm font-semibold",
                  active
                    ? "glass-segment-active text-foreground"
                    : "text-muted hover:text-foreground",
                )}
              >
                {t(value === "people" ? "search.tabPeople" : "search.tabPosts")}
              </button>
            );
          })}
        </div>
      </div>

      {showInitial ? (
        tab === "people" ? (
          <>
            <h2 className="px-4 pt-4 pb-1 text-sm font-semibold text-muted">
              {t("search.suggestedTitle")}
            </h2>
            {suggestedFailed && suggested.length === 0 ? (
              suggestedLoading ? (
                <div aria-busy="true">
                  <span role="status" className="sr-only">
                    {t("search.loading")}
                  </span>
                  <PeopleSkeleton />
                </div>
              ) : (
                <SearchError onRetry={retrySuggested} retrying={suggestedLoading} />
              )
            ) : suggestedLoading ? (
              <div aria-busy="true">
                <span role="status" className="sr-only">
                  {t("search.loading")}
                </span>
                <PeopleSkeleton />
              </div>
            ) : suggested.length === 0 ? (
              <EmptyState
                title={t("people.emptyTitle")}
                body={t("people.emptyBody")}
                icon="people"
              />
            ) : (
              <section aria-label={t("search.suggestedAria")} className="flex flex-col">
                {suggested.map((user) => (
                  <SearchPersonRow
                    key={user.id}
                    user={user}
                    meId={me.id}
                    onFollowChange={(following) =>
                      syncFollowState(setSuggested, user.id, following)
                    }
                  />
                ))}
              </section>
            )}
          </>
        ) : (
          <section className="flex flex-1 flex-col items-center justify-center px-8 py-16 text-center">
            <div className="flex h-20 w-20 items-center justify-center rounded-full bg-primary/10 text-primary">
              <SearchIcon className="h-9 w-9" />
            </div>
            <h2 className="mt-5 text-xl font-bold tracking-tight text-foreground">
              {t("search.postsPromptTitle")}
            </h2>
            <p className="mt-2 max-w-xs text-[15px] leading-relaxed text-muted">
              {t("search.postsPromptBody")}
            </p>
          </section>
        )
      ) : tab === "people" ? (
        peopleLoading ? (
          <div aria-busy="true">
            <span role="status" className="sr-only">
              {t("search.loading")}
            </span>
            <PeopleSkeleton />
          </div>
        ) : peopleFailed ? (
          <SearchError onRetry={retryPeople} retrying={peopleLoading} />
        ) : people.length === 0 ? (
          <EmptyState
            title={t("search.peopleEmptyTitle")}
            body={t("search.peopleEmptyBody")}
            icon="people"
          />
        ) : (
          <section aria-label={t("search.resultsAria")} className="flex flex-col">
            {people.map((user) => (
              <SearchPersonRow
                key={user.id}
                user={user}
                meId={me.id}
                onFollowChange={(following) => syncFollowState(setPeople, user.id, following)}
              />
            ))}
          </section>
        )
      ) : postsLoading ? (
        <div aria-busy="true">
          <span role="status" className="sr-only">
            {t("search.loading")}
          </span>
          <PostSkeleton />
          <PostSkeleton />
          <PostSkeleton />
        </div>
      ) : postsFailed ? (
        <SearchError onRetry={retryPosts} retrying={postsLoading} />
      ) : posts.length === 0 ? (
        <EmptyState
          title={t("search.postsEmptyTitle")}
          body={t("search.postsEmptyBody")}
          icon="search"
        />
      ) : (
        <>
          <section aria-label={t("search.resultsAria")} className="flex flex-col">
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
                {t("search.loadingMore")}
              </span>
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
                  void loadMorePosts();
                }}
                className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
              >
                {t("feed.retry")}
              </button>
            </div>
          ) : null}

          {postsHasMore && !loadingMore && !loadMoreFailed ? (
            <div className="flex justify-center px-4 py-4">
              <button
                type="button"
                onClick={() => void loadMorePosts()}
                className="press inline-flex h-11 items-center justify-center glass-pill rounded-full px-5 text-sm font-medium text-foreground hover:bg-surface"
              >
                {t("search.loadMore")}
              </button>
            </div>
          ) : null}

          {!postsHasMore && !loadingMore && !loadMoreFailed ? (
            <p className="py-6 text-center text-[13px] text-muted">{t("feed.end")}</p>
          ) : null}
        </>
      )}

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

      {toast ? <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} /> : null}
    </main>
  );
}
