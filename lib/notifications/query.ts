import type { SupabaseClient } from "@supabase/supabase-js";

import { NOTIFICATIONS_PAGE_SIZE } from "./constants";
import type {
  FeedNotification,
  NotificationType,
  NotificationsPage,
} from "./types";

interface NotificationRow {
  id: string;
  type: string;
  actor_id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  post_id: string | null;
  post_body: string | null;
  post_media_kind: string | null;
  comment_id: string | null;
  comment_body: string | null;
  created_at: string;
  read_at: string | null;
}

export interface NotificationCursor {
  created_at: string;
  id: string;
}

const NOTIFICATION_TYPES: readonly NotificationType[] = [
  "like",
  "comment",
  "reply",
  "follow",
  "repost",
];

function isNotificationType(value: string): value is NotificationType {
  return (NOTIFICATION_TYPES as readonly string[]).includes(value);
}

function mapRow(row: NotificationRow): FeedNotification | null {
  if (!isNotificationType(row.type)) return null;
  return {
    id: row.id,
    type: row.type,
    actor_id: row.actor_id,
    username: row.username ?? "",
    display_name: row.display_name ?? "",
    avatar_url: row.avatar_url,
    post_id: row.post_id,
    post_body: row.post_body,
    post_media_kind:
      row.post_media_kind === "image" || row.post_media_kind === "video"
        ? row.post_media_kind
        : null,
    comment_id: row.comment_id,
    comment_body: row.comment_body,
    created_at: row.created_at,
    read_at: row.read_at,
  };
}

/**
 * One newest-first inbox page via the security-invoker get_notifications RPC.
 * Requests one extra row to know whether another page exists and uses a
 * (created_at, id) keyset cursor so rows sharing a timestamp are not skipped.
 */
export async function fetchNotificationsPage(
  supabase: SupabaseClient,
  before: NotificationCursor | null,
): Promise<NotificationsPage> {
  const { data, error } = await supabase.rpc("get_notifications", {
    p_limit: NOTIFICATIONS_PAGE_SIZE + 1,
    p_before_created_at: before?.created_at ?? null,
    p_before_id: before?.id ?? null,
  });
  if (error) throw error;

  const rows = ((data ?? []) as NotificationRow[]).slice(0, NOTIFICATIONS_PAGE_SIZE + 1);
  const hasMore = rows.length > NOTIFICATIONS_PAGE_SIZE;
  const notifications = rows
    .slice(0, NOTIFICATIONS_PAGE_SIZE)
    .map(mapRow)
    .filter((row): row is FeedNotification => row !== null);

  return { notifications, hasMore };
}

/** Unread notification count for the signed-in caller (RLS limits rows to self). */
export async function fetchUnreadNotificationCount(supabase: SupabaseClient): Promise<number> {
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .is("read_at", null);
  if (error) throw error;
  return typeof count === "number" && count > 0 ? count : 0;
}
