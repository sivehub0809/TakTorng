import type { SupabaseClient } from "@supabase/supabase-js";

import { FEED_PAGE_SIZE } from "./constants";
import { normalizeMedia } from "./media";
import type { FeedComment, FeedPost, FeedUser } from "./types";

interface FeedRow {
  id: string;
  author_id: string;
  body: string | null;
  created_at: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  like_count: number | string | null;
  comment_count: number | string | null;
  liked_by_me: boolean | null;
  repost_count: number | string | null;
  reposted_by_me: boolean | null;
  media: unknown;
}

interface UserPostRow {
  id: string;
  author_id: string;
  body: string | null;
  created_at: string;
  post_media: unknown;
}

interface LikeRow {
  post_id: string;
  user_id: string;
}

interface CommentAuthorRow {
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

interface CommentRow {
  id: string;
  post_id: string;
  parent_id: string | null;
  author_id: string;
  body: string;
  created_at: string;
  profiles: CommentAuthorRow | CommentAuthorRow[] | null;
}

interface SinglePostRow {
  id: string;
  author_id: string;
  body: string | null;
  created_at: string;
  post_media: unknown;
}

export interface FeedPage {
  posts: FeedPost[];
  hasMore: boolean;
}

export interface PostWithComments {
  post: FeedPost;
  comments: FeedComment[];
}

export interface RepostCursor {
  reposted_at: string;
  post_id: string;
}

interface UserRepostRow {
  post_id: string;
  repost_body: string | null;
  reposted_at: string;
  author_id: string;
  body: string | null;
  created_at: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  like_count: number | string | null;
  comment_count: number | string | null;
  liked_by_me: boolean | null;
  repost_count: number | string | null;
  reposted_by_me: boolean | null;
  media: unknown;
}

function toCount(value: number | string | null | undefined): number {
  const parsed = typeof value === "string" ? Number(value) : (value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function mapRow(row: FeedRow): FeedPost {
  return {
    id: row.id,
    author_id: row.author_id,
    body: row.body ?? "",
    media: normalizeMedia(row.media),
    created_at: row.created_at,
    username: row.username ?? "",
    display_name: row.display_name ?? "",
    avatar_url: row.avatar_url,
    like_count: toCount(row.like_count),
    comment_count: toCount(row.comment_count),
    liked_by_me: Boolean(row.liked_by_me),
    repost_count: toCount(row.repost_count),
    reposted_by_me: Boolean(row.reposted_by_me),
  };
}

/**
 * One newest-first feed page via the security-invoker get_feed() RPC.
 * Requests one extra row to know whether another page exists; the cursor is
 * the raw created_at string of the last row (no Date round-trip).
 */
export async function fetchFeedPage(
  supabase: SupabaseClient,
  before: string | null,
  followingOnly = false,
): Promise<FeedPage> {
  const { data, error } = await supabase.rpc("get_feed", {
    p_limit: FEED_PAGE_SIZE + 1,
    p_before_created_at: before,
    p_following_only: followingOnly,
  });
  if (error) throw error;

  const rows = ((data ?? []) as FeedRow[]).slice(0, FEED_PAGE_SIZE + 1);
  const hasMore = rows.length > FEED_PAGE_SIZE;
  return { posts: rows.slice(0, FEED_PAGE_SIZE).map(mapRow), hasMore };
}

/**
 * One newest-first search results page via the search_posts() RPC (matches
 * post body and author username/display name). Same page shape as the feed.
 */
export async function searchPostsPage(
  supabase: SupabaseClient,
  query: string,
  before: string | null,
): Promise<FeedPage> {
  const { data, error } = await supabase.rpc("search_posts", {
    p_query: query,
    p_limit: FEED_PAGE_SIZE + 1,
    p_before_created_at: before,
  });
  if (error) throw error;

  const rows = ((data ?? []) as FeedRow[]).slice(0, FEED_PAGE_SIZE + 1);
  const hasMore = rows.length > FEED_PAGE_SIZE;
  return { posts: rows.slice(0, FEED_PAGE_SIZE).map(mapRow), hasMore };
}

/**
 * One newest-first page of a single author's posts. The posts table, likes,
 * comments and post_media are readable by any signed-in user under RLS, so
 * counts and liked_by_me are aggregated here (no extra RPC). Media comes from
 * the embedded post_media relation, ordered by position.
 */
export async function fetchUserPostsPage(
  supabase: SupabaseClient,
  author: FeedUser,
  viewerId: string,
  before: string | null,
): Promise<FeedPage> {
  let query = supabase
    .from("posts")
    .select("id, author_id, body, created_at, post_media(id, kind, storage_path, position)")
    .eq("author_id", author.id)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(FEED_PAGE_SIZE + 1);

  if (before) query = query.lt("created_at", before);

  const { data, error } = await query;
  if (error) throw error;

  const rows = ((data ?? []) as unknown as UserPostRow[]).slice(0, FEED_PAGE_SIZE + 1);
  const hasMore = rows.length > FEED_PAGE_SIZE;
  const pageRows = rows.slice(0, FEED_PAGE_SIZE);
  const ids = pageRows.map((row) => row.id);

  const likeCounts = new Map<string, number>();
  const commentCounts = new Map<string, number>();
  const repostCounts = new Map<string, number>();
  const likedByMe = new Set<string>();
  const repostedByMe = new Set<string>();

  if (ids.length > 0) {
    const [likesResult, commentsResult, repostsResult] = await Promise.all([
      supabase.from("likes").select("post_id, user_id").in("post_id", ids),
      supabase.from("comments").select("post_id").in("post_id", ids),
      supabase.from("reposts").select("post_id, user_id").in("post_id", ids),
    ]);
    if (likesResult.error) throw likesResult.error;
    if (commentsResult.error) throw commentsResult.error;
    if (repostsResult.error) throw repostsResult.error;

    for (const like of (likesResult.data ?? []) as LikeRow[]) {
      likeCounts.set(like.post_id, (likeCounts.get(like.post_id) ?? 0) + 1);
      if (like.user_id === viewerId) likedByMe.add(like.post_id);
    }
    for (const comment of (commentsResult.data ?? []) as { post_id: string }[]) {
      commentCounts.set(comment.post_id, (commentCounts.get(comment.post_id) ?? 0) + 1);
    }
    for (const repost of (repostsResult.data ?? []) as LikeRow[]) {
      repostCounts.set(repost.post_id, (repostCounts.get(repost.post_id) ?? 0) + 1);
      if (repost.user_id === viewerId) repostedByMe.add(repost.post_id);
    }
  }

  return {
    posts: pageRows.map((row) => ({
      id: row.id,
      author_id: row.author_id,
      body: row.body ?? "",
      media: normalizeMedia(row.post_media),
      created_at: row.created_at,
      username: author.username,
      display_name: author.display_name,
      avatar_url: author.avatar_url,
      like_count: likeCounts.get(row.id) ?? 0,
      comment_count: commentCounts.get(row.id) ?? 0,
      liked_by_me: likedByMe.has(row.id),
      repost_count: repostCounts.get(row.id) ?? 0,
      reposted_by_me: repostedByMe.has(row.id),
    })),
    hasMore,
  };
}

/**
 * One newest-first page of a user's reposts via the get_user_reposts() RPC,
 * including the original post, its author/media/counts and the optional quote
 * text the user wrote when reposting. Cursor is (reposted_at, post_id).
 */
export async function fetchUserRepostsPage(
  supabase: SupabaseClient,
  userId: string,
  cursor: RepostCursor | null,
): Promise<FeedPage> {
  const { data, error } = await supabase.rpc("get_user_reposts", {
    p_user_id: userId,
    p_limit: FEED_PAGE_SIZE + 1,
    p_before_reposted_at: cursor?.reposted_at ?? null,
    p_before_post_id: cursor?.post_id ?? null,
  });
  if (error) throw error;

  const rows = ((data ?? []) as UserRepostRow[]).slice(0, FEED_PAGE_SIZE + 1);
  const hasMore = rows.length > FEED_PAGE_SIZE;
  return {
    posts: rows.slice(0, FEED_PAGE_SIZE).map((row) => ({
      id: row.post_id,
      author_id: row.author_id,
      body: row.body ?? "",
      media: normalizeMedia(row.media),
      created_at: row.created_at,
      username: row.username ?? "",
      display_name: row.display_name ?? "",
      avatar_url: row.avatar_url,
      like_count: toCount(row.like_count),
      comment_count: toCount(row.comment_count),
      liked_by_me: Boolean(row.liked_by_me),
      repost_count: toCount(row.repost_count),
      reposted_by_me: Boolean(row.reposted_by_me),
      repost_body: row.repost_body ?? "",
      reposted_at: row.reposted_at,
    })),
    hasMore,
  };
}

/**
 * One post with its comments, for the /p/[id] deep link. Aggregates like,
 * comment and repost counts client-side (RLS lets signed-in users read all of
 * them). Returns null when the post does not exist or was deleted.
 */
export async function fetchPostById(
  supabase: SupabaseClient,
  postId: string,
  viewerId: string,
): Promise<PostWithComments | null> {
  const { data, error } = await supabase
    .from("posts")
    .select("id, author_id, body, created_at, post_media(id, kind, storage_path, position)")
    .eq("id", postId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as unknown as SinglePostRow;
  const [profileResult, likesResult, repostsResult, comments] = await Promise.all([
    supabase
      .from("profiles")
      .select("username, display_name, avatar_url")
      .eq("id", row.author_id)
      .maybeSingle(),
    supabase.from("likes").select("user_id").eq("post_id", postId),
    supabase.from("reposts").select("user_id").eq("post_id", postId),
    fetchComments(supabase, postId),
  ]);
  if (profileResult.error) throw profileResult.error;
  if (likesResult.error) throw likesResult.error;
  if (repostsResult.error) throw repostsResult.error;

  const author = profileResult.data as CommentAuthorRow | null;
  const likes = (likesResult.data ?? []) as { user_id: string }[];
  const reposts = (repostsResult.data ?? []) as { user_id: string }[];

  return {
    post: {
      id: row.id,
      author_id: row.author_id,
      body: row.body ?? "",
      media: normalizeMedia(row.post_media),
      created_at: row.created_at,
      username: author?.username ?? "",
      display_name: author?.display_name ?? "",
      avatar_url: author?.avatar_url ?? null,
      like_count: likes.length,
      comment_count: comments.length,
      liked_by_me: likes.some((like) => like.user_id === viewerId),
      repost_count: reposts.length,
      reposted_by_me: reposts.some((repost) => repost.user_id === viewerId),
    },
    comments,
  };
}

/** All comments on one post, oldest first, with each author's public profile. */
export async function fetchComments(
  supabase: SupabaseClient,
  postId: string,
): Promise<FeedComment[]> {
  const { data, error } = await supabase
    .from("comments")
    .select(
      "id, post_id, parent_id, author_id, body, created_at, profiles!comments_author_id_fkey(username, display_name, avatar_url)",
    )
    .eq("post_id", postId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;

  return ((data ?? []) as unknown as CommentRow[]).map((row) => {
    const author = Array.isArray(row.profiles) ? (row.profiles[0] ?? null) : row.profiles;
    return {
      id: row.id,
      post_id: row.post_id,
      parent_id: row.parent_id ?? null,
      author_id: row.author_id,
      body: row.body,
      created_at: row.created_at,
      username: author?.username ?? "",
      display_name: author?.display_name ?? "",
      avatar_url: author?.avatar_url ?? null,
    };
  });
}
