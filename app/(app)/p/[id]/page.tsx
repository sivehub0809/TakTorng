import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";

import { PostDeepLink } from "@/components/feed/post-deep-link";
import { fetchPostById } from "@/lib/feed/query";
import type { FeedUser } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: t("meta.post") };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Permanent post deep link (/p/[id]): server-loads the post, its author and
 * comments, then renders the pushed post screen. Missing/deleted posts (and
 * malformed ids) show the not-found screen; back falls back to "/".
 */
export default async function PostPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  if (!isSupabaseConfigured()) return null;

  const { id } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  if (!UUID_RE.test(id)) notFound();

  const { data: profile } = await supabase
    .from("profiles")
    .select("id, username, display_name, avatar_url")
    .eq("id", user.id)
    .maybeSingle();

  const row = profile as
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

  const me: FeedUser = {
    id: user.id,
    username: row?.username ?? metadataUsername,
    display_name:
      row?.display_name?.trim() || metadataName || user.email?.split("@")[0] || t("app.name"),
    avatar_url: row?.avatar_url ?? null,
  };

  const result = await fetchPostById(supabase, id, user.id);
  if (!result) notFound();

  return (
    <PostDeepLink
      initialPost={result.post}
      initialComments={result.comments}
      me={me}
    />
  );
}
