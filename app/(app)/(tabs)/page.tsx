import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { Feed } from "@/components/feed/feed";
import { Welcome } from "@/components/welcome";
import { fetchFeedPage } from "@/lib/feed/query";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.home") };

interface FeedPageProps {
  searchParams: Promise<{ welcome?: string | string[] }>;
}

/** Feed screen: loads my profile and the first page on the server. */
export default async function FeedPage({ searchParams }: FeedPageProps) {
  // Without env vars the root layout renders the setup message; don't crash here.
  if (!isSupabaseConfigured()) return null;

  const params = await searchParams;
  // Email confirmation redirects here with ?welcome=1; the overlay clears it.
  const welcomeFromCallback = params.welcome === "1";

  const supabase = await createClient();

  // The proxy already guards "/", this is a second line of defence.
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
    typeof user.user_metadata?.display_name === "string" ? user.user_metadata.display_name.trim() : "";
  const metadataUsername =
    typeof user.user_metadata?.username === "string" ? user.user_metadata.username.trim() : "";

  // The welcome greeting uses the real profile name only. If the profile row
  // or its name is missing, the overlay shows a plain "welcome".
  const welcomeName = row?.display_name?.trim() ?? "";

  const me: FeedUser = {
    id: user.id,
    username: row?.username ?? metadataUsername,
    display_name:
      row?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name"),
    avatar_url: row?.avatar_url ?? null,
  };

  let initialPosts: FeedPost[] = [];
  let initialHasMore = false;
  let initialFailed = false;

  try {
    const page = await fetchFeedPage(supabase, null);
    initialPosts = page.posts;
    initialHasMore = page.hasMore;
  } catch {
    // The client shows an error state with a working Retry button.
    initialFailed = true;
  }

  return (
    <>
      <Welcome name={welcomeName} initialFromCallback={welcomeFromCallback} />
      <Feed
        me={me}
        initialPosts={initialPosts}
        initialHasMore={initialHasMore}
        initialFailed={initialFailed}
      />
    </>
  );
}
