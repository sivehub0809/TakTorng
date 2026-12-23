import type { SupabaseClient } from "@supabase/supabase-js";

import type { FeedProfile } from "@/lib/feed/types";

import type { FollowListUser, SocialStats, SocialUser } from "./types";

interface StatsRow {
  follower_count: number | string | null;
  following_count: number | string | null;
  is_following: boolean | null;
  follows_me: boolean | null;
}

interface SearchPersonRow {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
  follower_count: number | string | null;
  is_following: boolean | null;
}

interface ProfileRelation {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  bio: string | null;
}

interface FollowListRow {
  follower_id?: string;
  following_id?: string;
  profiles: ProfileRelation | ProfileRelation[] | null;
}

function toCount(value: number | string | null | undefined): number {
  const parsed = typeof value === "string" ? Number(value) : (value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function toProfile(relation: ProfileRelation): FeedProfile {
  return {
    id: relation.id,
    username: relation.username ?? "",
    display_name: relation.display_name ?? "",
    avatar_url: relation.avatar_url,
    bio: relation.bio,
  };
}

/** One profile by username, or null when the username does not exist. */
export async function fetchProfileByUsername(
  supabase: SupabaseClient,
  username: string,
): Promise<FeedProfile | null> {
  const { data, error } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url, bio")
    .eq("username", username)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return toProfile(data as ProfileRelation);
}

/** Counts + follow state for a profile, relative to the signed-in caller. */
export async function fetchProfileStats(
  supabase: SupabaseClient,
  profileId: string,
): Promise<SocialStats> {
  const { data, error } = await supabase.rpc("get_profile_stats", { p_user_id: profileId });
  if (error) throw error;

  const row = (Array.isArray(data) ? data[0] : data) as StatsRow | null;
  return {
    followerCount: toCount(row?.follower_count),
    followingCount: toCount(row?.following_count),
    isFollowing: Boolean(row?.is_following),
    followsMe: Boolean(row?.follows_me),
  };
}

/** All profile ids the viewer follows (used to seed follow buttons). */
export async function fetchFollowingIds(
  supabase: SupabaseClient,
  viewerId: string,
): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("follows")
    .select("following_id")
    .eq("follower_id", viewerId);
  if (error) throw error;
  return new Set(
    ((data ?? []) as { following_id: string }[]).map((row) => row.following_id),
  );
}

/**
 * People search RPC. An empty query returns suggested profiles (excluding the
 * caller) ordered by follower count, with the viewer's follow state included.
 */
export async function searchPeople(
  supabase: SupabaseClient,
  query: string,
  limit = 20,
): Promise<SocialUser[]> {
  const { data, error } = await supabase.rpc("search_people", {
    p_query: query,
    p_limit: limit,
  });
  if (error) throw error;

  return ((data ?? []) as SearchPersonRow[]).map((row) => ({
    id: row.id,
    username: row.username ?? "",
    display_name: row.display_name ?? "",
    avatar_url: row.avatar_url,
    bio: row.bio,
    followerCount: toCount(row.follower_count),
    isFollowing: Boolean(row.is_following),
  }));
}

/**
 * Followers or following list for a profile, newest follow first. Each row
 * carries the viewer's follow state so its Follow button starts correct.
 */
export async function fetchFollowList(
  supabase: SupabaseClient,
  profileId: string,
  kind: "followers" | "following",
  viewerId: string,
): Promise<FollowListUser[]> {
  const selectId = kind === "followers" ? "follower_id" : "following_id";
  const matchColumn = kind === "followers" ? "following_id" : "follower_id";
  const relation =
    kind === "followers"
      ? "profiles!follows_follower_id_fkey(id, username, display_name, avatar_url, bio)"
      : "profiles!follows_following_id_fkey(id, username, display_name, avatar_url, bio)";

  const { data, error } = await supabase
    .from("follows")
    .select(`${selectId}, ${relation}`)
    .eq(matchColumn, profileId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw error;

  const rows = ((data ?? []) as unknown as FollowListRow[])
    .map((row) => {
      const relationValue = Array.isArray(row.profiles) ? (row.profiles[0] ?? null) : row.profiles;
      return relationValue ? toProfile(relationValue) : null;
    })
    .filter((profile): profile is FeedProfile => profile !== null);

  const ids = rows.map((profile) => profile.id);
  const following = new Set<string>();

  if (ids.length > 0) {
    const { data: followRows, error: followError } = await supabase
      .from("follows")
      .select("following_id")
      .eq("follower_id", viewerId)
      .in("following_id", ids);
    if (followError) throw followError;
    for (const row of (followRows ?? []) as { following_id: string }[]) {
      following.add(row.following_id);
    }
  }

  return rows.map((profile) => ({
    ...profile,
    isFollowing: following.has(profile.id),
  }));
}
