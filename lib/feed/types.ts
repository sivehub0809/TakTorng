/** Shapes returned by the feed data layer to the UI. */

export interface FeedUser {
  id: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

/** A public profile row (bio is only needed on profile screens). */
export interface FeedProfile extends FeedUser {
  bio: string | null;
}

export type FeedMediaKind = "image" | "video";

/** One ordered attachment of a post (photo in post-images, video in post-videos). */
export interface FeedMedia {
  id: string;
  kind: FeedMediaKind;
  /** Storage path inside the bucket, under the author's `<uid>/` folder. */
  path: string;
  position: number;
}

/** A comment with its author's public profile fields flattened in. */
export interface FeedComment {
  id: string;
  post_id: string;
  /** Top-level comment this replies to (replies are one level deep). */
  parent_id: string | null;
  author_id: string;
  body: string;
  created_at: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
}

export interface FeedPost {
  id: string;
  author_id: string;
  body: string;
  media: FeedMedia[];
  created_at: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
  repost_count: number;
  reposted_by_me: boolean;
  /** Optional quote/description written when this post was reposted. */
  repost_body?: string | null;
  /** When the profile owner reposted this post (profile Reposts tab only). */
  reposted_at?: string | null;
}
