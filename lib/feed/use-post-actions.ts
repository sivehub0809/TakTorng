"use client";

import { useState, type Dispatch, type SetStateAction } from "react";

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
}

/**
 * Shared optimistic actions for a list of posts: like and repost toggles,
 * delete my post (with restore at the old index on failure), the share sheet
 * state and the post screen's comment count adjustments. Used by the feed,
 * profile post lists, search results and the /p/[id] deep-link screen.
 */
export function usePostActions({ me, posts, setPosts, onError }: UsePostActionsOptions) {
  const [pendingLikes, setPendingLikes] = useState<Set<string>>(() => new Set());
  const [pendingReposts, setPendingReposts] = useState<Set<string>>(() => new Set());
  const [deletingPost, setDeletingPost] = useState<FeedPost | null>(null);
  const [commentPostId, setCommentPostId] = useState<string | null>(null);
  const [sharingPost, setSharingPost] = useState<FeedPost | null>(null);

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
      onError(t("post.likeError"));
    } finally {
      setPendingLikes((prev) => {
        const next = new Set(prev);
        next.delete(postId);
        return next;
      });
    }
  }

  async function toggleRepost(postId: string) {
    if (pendingReposts.has(postId)) return;
    const target = posts.find((post) => post.id === postId);
    if (!target) return;

    const nextReposted = !target.reposted_by_me;
    const previousReposted = target.reposted_by_me;
    const previousCount = target.repost_count;

    setPendingReposts((prev) => new Set(prev).add(postId));
    setPosts((prev) =>
      prev.map((post) =>
        post.id === postId
          ? {
              ...post,
              reposted_by_me: nextReposted,
              repost_count: Math.max(0, post.repost_count + (nextReposted ? 1 : -1)),
            }
          : post,
      ),
    );

    try {
      const supabase = createClient();
      if (nextReposted) {
        const { error } = await supabase
          .from("reposts")
          .insert({ post_id: postId, user_id: me.id });
        // 23505 = already reposted in another tab; the end state is the same.
        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase
          .from("reposts")
          .delete()
          .eq("post_id", postId)
          .eq("user_id", me.id);
        if (error) throw error;
      }
    } catch {
      setPosts((prev) =>
        prev.map((post) =>
          post.id === postId
            ? { ...post, reposted_by_me: previousReposted, repost_count: previousCount }
            : post,
        ),
      );
      onError(t("post.repostError"));
    } finally {
      setPendingReposts((prev) => {
        const next = new Set(prev);
        next.delete(postId);
        return next;
      });
    }
  }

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
  }

  function adjustCommentCount(postId: string, delta: number) {
    setPosts((prev) =>
      prev.map((post) =>
        post.id === postId
          ? { ...post, comment_count: Math.max(0, post.comment_count + delta) }
          : post,
      ),
    );
  }

  const activeCommentPost = commentPostId
    ? (posts.find((post) => post.id === commentPostId) ?? null)
    : null;

  return {
    pendingLikes,
    toggleLike,
    pendingReposts,
    toggleRepost,
    deletingPost,
    openDelete: (post: FeedPost) => setDeletingPost(post),
    closeDelete: () => setDeletingPost(null),
    deletePost,
    activeCommentPost,
    openComments: (post: FeedPost) => setCommentPostId(post.id),
    closeComments: () => setCommentPostId(null),
    adjustCommentCount,
    sharingPost,
    openShare: (post: FeedPost) => setSharingPost(post),
    closeShare: () => {
      setSharingPost(null);
    },
  };
}
