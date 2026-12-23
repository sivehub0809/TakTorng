import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PeopleDirectory } from "@/components/people/people-directory";
import type { FeedProfile } from "@/lib/feed/types";
import { fetchFollowingIds } from "@/lib/social/query";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.people") };

/** People tab: lists every profile; each row opens /u/[username]. */
export default async function PeoplePage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  let profiles: FeedProfile[] = [];
  let failed = false;

  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, username, display_name, avatar_url, bio")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;

    const rows = (data ?? []) as {
      id: string;
      username: string | null;
      display_name: string | null;
      avatar_url: string | null;
      bio: string | null;
    }[];
    profiles = rows.map((row) => ({
      id: row.id,
      username: row.username ?? "",
      display_name: row.display_name ?? "",
      avatar_url: row.avatar_url,
      bio: row.bio,
    }));
  } catch {
    // The client shows an error state with a working Retry button.
    failed = true;
  }

  let followingIds: string[] = [];
  try {
    followingIds = [...(await fetchFollowingIds(supabase, user.id))];
  } catch {
    // Follow buttons still work; they just start from the unfollowed state.
  }

  return (
    <PeopleDirectory
      meId={user.id}
      initialProfiles={profiles}
      initialFollowingIds={followingIds}
      initialFailed={failed}
    />
  );
}
