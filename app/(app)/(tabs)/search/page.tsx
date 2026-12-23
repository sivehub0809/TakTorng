import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { SearchScreen } from "@/components/search/search-screen";
import type { FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { searchPeople } from "@/lib/social/query";
import type { SocialUser } from "@/lib/social/types";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.search") };

/** Search tab: loads my profile and suggested people on the server. */
export default async function SearchPage() {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  const row = profile as
    | { username: string | null; display_name: string | null; avatar_url: string | null }
    | null;

  const metadataName =
    typeof user.user_metadata?.display_name === "string"
      ? user.user_metadata.display_name.trim()
      : "";
  const metadataUsername =
    typeof user.user_metadata?.username === "string"
      ? user.user_metadata.username.trim()
      : "";

  const me: FeedUser = {
    id: user.id,
    username: row?.username ?? metadataUsername,
    display_name:
      row?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name"),
    avatar_url: row?.avatar_url ?? null,
  };

  let initialSuggested: SocialUser[] = [];
  let initialSuggestedFailed = false;
  try {
    initialSuggested = await searchPeople(supabase, "", 20);
  } catch {
    initialSuggestedFailed = true;
  }

  return (
    <SearchScreen
      me={me}
      initialSuggested={initialSuggested}
      initialSuggestedFailed={initialSuggestedFailed}
    />
  );
}
