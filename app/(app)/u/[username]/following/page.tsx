import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { FollowList } from "@/components/social/follow-list";
import { t } from "@/lib/i18n";
import { fetchFollowList, fetchProfileByUsername } from "@/lib/social/query";
import type { FollowListUser } from "@/lib/social/types";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.following") };

/** Pushed following screen for /u/[username]. */
export default async function FollowingPage({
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

  const profile = await fetchProfileByUsername(supabase, username);
  if (!profile) notFound();

  let users: FollowListUser[] = [];
  let failed = false;
  try {
    users = await fetchFollowList(supabase, profile.id, "following", user.id);
  } catch {
    failed = true;
  }

  return (
    <FollowList
      key={`following-${profile.id}`}
      profileId={profile.id}
      profileName={profile.display_name || profile.username}
      kind="following"
      meId={user.id}
      initialUsers={users}
      initialFailed={failed}
      fallbackHref={`/u/${encodeURIComponent(profile.username)}`}
    />
  );
}
