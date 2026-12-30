"use client";

import {
  useCallback,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";

import { REPOST_BODY_MAX } from "@/lib/feed/constants";
import { deleteMediaFiles } from "@/lib/feed/storage";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface UsePostActionsOptions {
  me: FeedUser;
  posts: FeedPost[];
  setPosts: Dispatch<SetStateAction<FeedPost[]>>;
  /** Shows a small non-blocking error (toast). */
  onError: (message: string) => void;
  /** Remove the row when I undo my own repost (profile Reposts tab). */
  removeOnUnrepost?: boolean;
}

function syncPending(
  ref: { current: Set<string> },
  setter: Dispatch<SetStateAction<Set<string>>>,
  id: string,
  pending: boolean,
) {
  if (pending) ref.current.add(id);
  else ref.current.delete(id);
  setter(new Set(ref.current));
}

/**
 * Shared optimistic actions for a list of posts: like, repost (with an optional
 * quote/description), delete my post (with restore at the old index on
 * failure), the share sheet state and post-screen comment count adjustments.
 * Used by the feed, profile post/repost lists, search results and /p/[id].
 *
 * Callbacks are stable across list updates so memoized PostRow components do
 * not re-render every row when one post changes.
 */
export function usePostActions({
  me,
  posts,
  setPosts,
  onError,
  removeOnUnrepost = false,
}: UsePostActionsOptions) {
  const [pendingLikes, setPendingLikes] = useState<Set<string>>(() => new Set());
  const [pendingReposts, setPendingReposts] = useState<Set<string>>(() => new Set());
  const [deletingPost, setDeletingPost] = useState<FeedPost | null>(null);
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [sharingPost, setSharingPost] = useState<FeedPost | null>(null);
  const [repostingPost, setRepostingPost] = useState<FeedPost | null>(null);

  const postsRef = useRef(posts);
  const onErrorRef = useRef(onError);
  const meIdRef = useRef(me.id);
  const removeOnUnrepostRef = useRef(removeOnUnrepost);
  const pendingLikesRef = useRef<Set<string>>(new Set());
  const pendingRepostsRef = useRef<Set<string>>(new Set());

  postsRef.current = posts;
  onErrorRef.current = onError;
  meIdRef.current = me.id;
  removeOnUnrepostRef.current = removeOnUnrepost;

  const toggleLike = useCallback(
    async (postId: string) => {
      if (pendingLikesRef.current.has(postId)) return;
      const target = postsRef.current.find((post) => post.id === postId);
      if (!target) return;

      const nextLiked = !target.liked_by_me;
      const previousLiked = target.liked_by_me;
      const previousCount = target.like_count;

      syncPending(pendingLikesRef, setPendingLikes, postId, true);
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
            .insert({ post_id: postId, user_id: meIdRef.current });
          // 23505 = already liked in another tab; the end state is the same.
          if (error && error.code !== "23505") throw error;
        } else {
          const { error } = await supabase
            .from("likes")
            .delete()
            .eq("post_id", postId)
            .eq("user_id", meIdRef.current);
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
        onErrorRef.current(t("post.likeError"));
      } finally {
        syncPending(pendingLikesRef, setPendingLikes, postId, false);
      }
    },
    [setPosts],
  );

  const addRepost = useCallback(
    async (postId: string, rawBody: string, reportError: boolean): Promise<boolean> => {
      if (pendingRepostsRef.current.has(postId)) return false;
      const target = postsRef.current.find((post) => post.id === postId);
      if (!target) return false;

      const quote = rawBody.trim();
      if (quote.length > REPOST_BODY_MAX) return false;
      if (target.reposted_by_me) return true;

      const previousReposted = target.reposted_by_me;
      const previousCount = target.repost_count;
      const previousBody = target.repost_body;
      const previousRepostedAt = target.reposted_at;
      const repostedAt = new Date().toISOString();

      syncPending(pendingRepostsRef, setPendingReposts, postId, true);
      setPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? {
                ...post,
                reposted_by_me: true,
                repost_count: post.repost_count + 1,
                repost_body: quote,
                reposted_at: repostedAt,
              }
            : post,
        ),
      );

      try {
        const supabase = createClient();
        const { error } = await supabase
          .from("reposts")
          .insert({ post_id: postId, user_id: meIdRef.current, body: quote });
        if (error) {
          if (error.code === "23505") {
            // Already reposted from another tab: update the quote text so the
            // description written here is kept.
            const { error: updateError } = await supabase
              .from("reposts")
              .update({ body: quote })
              .eq("post_id", postId)
              .eq("user_id", meIdRef.current);
            if (updateError) throw updateError;
          } else {
            throw error;
          }
        }
        return true;
      } catch {
        setPosts((prev) =>
          prev.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  reposted_by_me: previousReposted,
                  repost_count: previousCount,
                  repost_body: previousBody,
                  reposted_at: previousRepostedAt,
                }
              : post,
          ),
        );
        if (reportError) onErrorRef.current(t("post.repostError"));
        return false;
      } finally {
        syncPending(pendingRepostsRef, setPendingReposts, postId, false);
      }
    },
    [setPosts],
  );

  const removeRepost = useCallback(
    async (postId: string, reportError = true): Promise<boolean> => {
      if (pendingRepostsRef.current.has(postId)) return false;
      const target = postsRef.current.find((post) => post.id === postId);
      if (!target) return false;
      if (!target.reposted_by_me) return true;

      const index = postsRef.current.findIndex((post) => post.id === postId);
      const previousCount = target.repost_count;
      const previousBody = target.repost_body;
      const previousRepostedAt = target.reposted_at;
      const removeRow = removeOnUnrepostRef.current;

      syncPending(pendingRepostsRef, setPendingReposts, postId, true);
      setPosts((prev) =>
        removeRow
          ? prev.filter((post) => post.id !== postId)
          : prev.map((post) =>
              post.id === postId
                ? {
                    ...post,
                    reposted_by_me: false,
                    repost_count: Math.max(0, post.repost_count - 1),
                    repost_body: null,
                    reposted_at: null,
                  }
                : post,
            ),
      );

      try {
        const supabase = createClient();
        const { error } = await supabase
          .from("reposts")
          .delete()
          .eq("post_id", postId)
          .eq("user_id", meIdRef.current);
        if (error) throw error;
        return true;
      } catch {
        setPosts((prev) => {
          if (removeRow) {
            if (prev.some((post) => post.id === postId)) return prev;
            const next = [...prev];
            next.splice(Math.max(0, Math.min(index, next.length)), 0, target);
            return next;
          }
          return prev.map((post) =>
            post.id === postId
              ? {
                  ...post,
                  reposted_by_me: true,
                  repost_count: previousCount,
                  repost_body: previousBody,
                  reposted_at: previousRepostedAt,
                }
              : post,
          );
        });
        if (reportError) onErrorRef.current(t("post.repostError"));
        return false;
      } finally {
        syncPending(pendingRepostsRef, setPendingReposts, postId, false);
      }
    },
    [setPosts],
  );

  const toggleRepost = useCallback(
    (postId: string) => {
      if (pendingRepostsRef.current.has(postId)) return;
      const target = postsRef.current.find((post) => post.id === postId);
      if (!target) return;
      if (target.reposted_by_me) void removeRepost(postId);
      else void addRepost(postId, "", true);
    },
    [addRepost, removeRepost],
  );

  /**
   * Repost button handler: un-reposting is immediate; reposting opens the
   * repost sheet so the user can write an optional description first.
   */
  const handleRepostClick = useCallback(
    (postId: string) => {
      if (pendingRepostsRef.current.has(postId)) return;
      const target = postsRef.current.find((post) => post.id === postId);
      if (!target) return;
      if (target.reposted_by_me) void removeRepost(postId);
      else setRepostingPost(target);
    },
    [removeRepost],
  );

  const submitRepost = useCallback(
    (postId: string, body: string) => addRepost(postId, body, false),
    [addRepost],
  );

  const closeRepost = useCallback(() => setRepostingPost(null), []);

  const deletePost = useCallback(
    async (post: FeedPost): Promise<boolean> => {
      const index = postsRef.current.findIndex((item) => item.id === post.id);
      setPosts((prev) => prev.filter((item) => item.id !== post.id));

      try {
        const supabase = createClient();
        const { data, error } = await supabase
          .from("posts")
          .delete()
          .eq("id", post.id)
          .eq("author_id", meIdRef.current)
          .select("id");
        if (error) throw error;
        // RLS filters rows silently; an empty result means nothing was deleted.
        if (!data || data.length === 0) throw new Error("Post was not deleted");

        // Remove the stored photos/video after the row is gone. Supabase Storage
        // files are deleted through the Storage API, never by deleting SQL rows.
        await deleteMediaFiles(supabase, post.media);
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
    },
    [setPosts],
  );

  const adjustCommentCount = useCallback(
    (postId: string, delta: number) => {
      setPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? { ...post, comment_count: Math.max(0, post.comment_count + delta) }
            : post,
        ),
      );
    },
    [setPosts],
  );

  const openDelete = useCallback((post: FeedPost) => setDeletingPost(post), []);
  const closeDelete = useCallback(() => setDeletingPost(null), []);
  const openComments = useCallback((post: FeedPost) => setCommentPostId(post.id), []);
  const closeComments = useCallback(() => setCommentPostId(null), []);
  const openShare = useCallback((post: FeedPost) => setSharingPost(post), []);
  const closeShare = useCallback(() => setSharingPost(null), []);

  const activeCommentPost = commentPostId
    ? (posts.find((post) => post.id === commentPostId) ?? null)
    : null;

  return {
    pendingLikes,
    toggleLike,
    pendingReposts,
    toggleRepost,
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
  };
}
