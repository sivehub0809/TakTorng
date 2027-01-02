import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { ScreenHeader } from "@/components/app/screen-header";
import { ChatHeaderButton } from "@/components/chat/chat-header-button";
import { ProfileScreen } from "@/components/profile/profile-screen";
import { NotificationButton } from "@/components/push/notification-button";
import { fetchUserPostsPage } from "@/lib/feed/query";
import type { FeedPost, FeedProfile } from "@/lib/feed/types";
import { fetchProfileStats } from "@/lib/social/query";
import type { SocialStats } from "@/lib/social/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.profile") };

/** Profile tab: my profile, edit sheet, logout and my posts. */
export default async function ProfilePage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url, bio")
    .eq("id", user.id)
    .maybeSingle();

  const row = profile as
    | {
        username: string | null;
        display_name: string | null;
        avatar_url: string | null;
        bio: string | null;
      }
    | null;

  const metadataName =
    typeof user.user_metadata?.display_name === "string"
      ? user.user_metadata.display_name.trim()
      : "";
  const metadataUsername =
    typeof user.user_metadata?.username === "string" ? user.user_metadata.username.trim() : "";

  const me: FeedProfile = {
    id: user.id,
    username: row?.username ?? metadataUsername,
    display_name:
      row?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name"),
    avatar_url: row?.avatar_url ?? null,
    bio: row?.bio ?? null,
  };

  let initialPosts: FeedPost[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchUserPostsPage(supabase, me, me.id, null);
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
    initialStats = await fetchProfileStats(supabase, me.id);
  } catch {
    // The profile still renders with zero counts if the stats RPC fails.
  }

  return (
    <main className="flex flex-1 flex-col pb-[calc(6rem_+_env(safe-area-inset-bottom))]">
      <ScreenHeader
        title={t("nav.profile")}
        right={
          <div className="flex items-center gap-0.5">
            <NotificationButton />
            <ChatHeaderButton />
          </div>
        }
      />
      <ProfileScreen
        profile={me}
        viewer={me}
        initialStats={initialStats}
        initialPosts={initialPosts}
        initialHasMore={initialHasMore}
        initialFailed={initialFailed}
        editable
      />
    </main>
  );
}
