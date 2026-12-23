import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Optimistically follow or unfollow a profile. RLS enforces that the caller
 * can only write rows where follower_id = auth.uid(); a duplicate follow
 * (23505) is treated as success because the end state is the same.
 */
export async function setFollowing(
  supabase: SupabaseClient,
  followerId: string,
  targetId: string,
  following: boolean,
): Promise<void> {
  if (following) {
    const { error } = await supabase
      .from("follows")
      .insert({ follower_id: followerId, following_id: targetId });
    if (error && error.code !== "23505") throw error;
    return;
  }

  const { error } = await supabase
    .from("follows")
    .delete()
    .eq("follower_id", followerId)
    .eq("following_id", targetId);
  if (error) throw error;
}
