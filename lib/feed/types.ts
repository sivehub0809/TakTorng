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

/** A comment with its author's public profile fields flattened in. */
export interface FeedComment {
  id: string;
  post_id: string;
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
  image_path: string | null;
  created_at: string;
  username: string;
  display_name: string;
  avatar_url: string | null;
  like_count: number;
  comment_count: number;
  liked_by_me: boolean;
}
