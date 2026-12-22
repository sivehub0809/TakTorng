/** Shapes returned by the feed data layer to the UI. */

export interface FeedUser {
  id: string;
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
