import type { FeedProfile } from "@/lib/feed/types";

/** Follower/following counts and follow relationship for one profile. */
export interface SocialStats {
  followerCount: number;
  followingCount: number;
  isFollowing: boolean;
  followsMe: boolean;
}

/** A profile row with its follower count and the viewer's follow state. */
export interface SocialUser extends FeedProfile {
  followerCount: number;
  isFollowing: boolean;
}

/** A row in a followers / following list. */
export interface FollowListUser extends FeedProfile {
  isFollowing: boolean;
}
