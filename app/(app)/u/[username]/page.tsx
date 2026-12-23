import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PushedScreen } from "@/components/app/pushed-screen";
import { ProfileScreen } from "@/components/profile/profile-screen";
import { fetchUserPostsPage } from "@/lib/feed/query";
import type { FeedPost, FeedProfile, FeedUser } from "@/lib/feed/types";
import { fetchProfileStats } from "@/lib/social/query";
import type { SocialStats } from "@/lib/social/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.profile") };

/**
 * Public profile pushed screen (/u/[username]): profile header and that
 * person's posts. Back slides back; unknown usernames show the not-found UI.
 */
export default async function UserProfilePage({
  params,
}: {
  params: Promise<{ username: string }>;
}) {
  if (!isSupabaseConfigured()) return null;

  const { username } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profileRow, error: profileError } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url, bio")
    .eq("username", username)
    .maybeSingle();
  if (profileError) throw profileError;
  if (!profileRow) notFound();

  const row = profileRow as {
    id: string;
    username: string | null;
    display_name: string | null;
    avatar_url: string | null;
    bio: string | null;
  };

  const profile: FeedProfile = {
    id: row.id,
    username: row.username ?? username,
    display_name: row.display_name ?? "",
    avatar_url: row.avatar_url,
    bio: row.bio,
  };

  let viewer: FeedUser;
  if (row.id === user.id) {
    viewer = profile;
  } else {
    const { data: viewerRow } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url")
      .eq("id", user.id)
      .maybeSingle();
    const v = viewerRow as
      | {
          username: string | null;
          display_name: string | null;
          avatar_url: string | null;
        }
      | null;
    const metadataName =
      typeof user.user_metadata?.display_name === "string"
        ? user.user_metadata.display_name.trim()
        : "";
    const metadataUsername =
      typeof user.user_metadata?.username === "string"
        ? user.user_metadata.username.trim()
        : "";
    viewer = {
      id: user.id,
      username: v?.username ?? metadataUsername,
      display_name:
        v?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name"),
      avatar_url: v?.avatar_url ?? null,
    };
  }

  let initialPosts: FeedPost[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchUserPostsPage(supabase, profile, user.id, null);
    initialPosts = page.posts;
    initialHasMore = page.hasMore;
  } catch {
    initialFailed = true;
  }

  let initialStats: SocialStats = {
    followerCount: 0,
    followingCount: 0,
    isFollowing: false,
    followsMe: false,
  };
  try {
    initialStats = await fetchProfileStats(supabase, profile.id);
  } catch {
    // The profile still renders with zero counts if the stats RPC fails.
  }

  return (
    <PushedScreen title={t("meta.profile")} fallbackHref="/people">
      <ProfileScreen
        key={profile.id}
        profile={profile}
        viewer={viewer}
        initialStats={initialStats}
        initialPosts={initialPosts}
        initialHasMore={initialHasMore}
        initialFailed={initialFailed}
      />
    </PushedScreen>
  );
}
