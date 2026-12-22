import type { SupabaseClient } from "@supabase/supabase-js";

import { FEED_PAGE_SIZE } from "./constants";
import type { FeedPost } from "./types";

interface FeedRow {
  id: string;
  author_id: string;
  body: string | null;
  image_path: string | null;
  created_at: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  like_count: number | string | null;
  comment_count: number | string | null;
  liked_by_me: boolean | null;
}

export interface FeedPage {
  posts: FeedPost[];
  hasMore: boolean;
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
    image_path: row.image_path,
    created_at: row.created_at,
    username: row.username ?? "",
    display_name: row.display_name ?? "",
    avatar_url: row.avatar_url,
    like_count: toCount(row.like_count),
    comment_count: toCount(row.comment_count),
    liked_by_me: Boolean(row.liked_by_me),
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
): Promise<FeedPage> {
  const { data, error } = await supabase.rpc("get_feed", {
    p_limit: FEED_PAGE_SIZE + 1,
    p_before_created_at: before,
  });
  if (error) throw error;

  const rows = ((data ?? []) as FeedRow[]).slice(0, FEED_PAGE_SIZE + 1);
  const hasMore = rows.length > FEED_PAGE_SIZE;
  return { posts: rows.slice(0, FEED_PAGE_SIZE).map(mapRow), hasMore };
}
