/** Shapes returned by the notifications data layer to the UI. */

export type NotificationType = "like" | "comment" | "reply" | "follow" | "repost";

/** One inbox row with its actor's public profile and post/comment preview data. */
export interface FeedNotification {
  id: string;
  type: NotificationType;
  actor_id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  post_id: string | null;
  /** Preview text of the related post (null for follows and empty/media-only posts). */
  post_body: string | null;
  post_media_kind: "image" | "video" | null;
  comment_id: string | null;
  /** Preview text of the related comment or reply. */
  comment_body: string | null;
  created_at: string;
  read_at: string | null;
}

export interface NotificationsPage {
  notifications: FeedNotification[];
  hasMore: boolean;
}
