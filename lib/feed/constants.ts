/** Feed limits, buckets and media rules shared by server and client code. */

export const FEED_PAGE_SIZE = 20;
export const POST_BODY_MAX = 2000;
export const COMMENT_BODY_MAX = 500;
export const REPOST_BODY_MAX = 500;

/** Up to 5 photos, or a single video, per post. */
export const POST_MEDIA_MAX = 5;

export const POST_IMAGES_BUCKET = "post-images";
export const POST_VIDEOS_BUCKET = "post-videos";
export const AVATARS_BUCKET = "avatars";

export const POST_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const POST_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;

export const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const ALLOWED_IMAGE_ACCEPT = ALLOWED_IMAGE_TYPES.join(",");

export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;
export const ALLOWED_VIDEO_ACCEPT = ALLOWED_VIDEO_TYPES.join(",");
