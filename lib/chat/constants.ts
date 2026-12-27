/** Direct-chat limits and media rules shared by server and client code. */

/** Conversations loaded per chat-list page (one extra row is requested for hasMore). */
export const CHATS_PAGE_SIZE = 20;

/** Messages loaded per thread page, newest first from the RPC. */
export const CHAT_MESSAGES_PAGE_SIZE = 30;

/** Maximum message / caption length (characters) enforced by the composer and the DB check. */
export const CHAT_BODY_MAX = 4000;

/** Group name limits enforced by the SQL constraint and client validation. */
export const CHAT_GROUP_TITLE_MAX = 80;
export const CHAT_GROUP_MAX_MEMBERS = 50;

/** Show the live character counter once the draft gets this close to the limit. */
export const CHAT_COUNTER_THRESHOLD = 200;

/** How long a received typing signal keeps the header indicator on. */
export const CHAT_TYPING_TIMEOUT_MS = 3500;

/** Minimum gap between outgoing typing signals while the draft keeps changing. */
export const CHAT_TYPING_THROTTLE_MS = 1200;

/** List previews are single-line; the database stores up to 200 characters. */
export const CHAT_PREVIEW_MAX = 200;

/** Private Storage bucket holding chat photos, videos and voice notes. */
export const CHAT_MEDIA_BUCKET = "chat-media";

export const CHAT_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const CHAT_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
export const CHAT_AUDIO_MAX_BYTES = 10 * 1024 * 1024;

/** Voice notes shorter than this are treated as accidental taps. */
export const CHAT_AUDIO_MIN_MS = 400;

/** Voice notes are stopped and sent automatically at this length (5 minutes). */
export const CHAT_AUDIO_MAX_MS = 5 * 60 * 1000;

/** Signed media URLs are valid for one hour and cached on the client. */
export const CHAT_MEDIA_URL_TTL_SECONDS = 3600;

export const CHAT_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;
export const CHAT_VIDEO_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const CHAT_AUDIO_TYPES = [
  "audio/webm",
  "audio/mp4",
  "audio/ogg",
  "audio/mpeg",
  "audio/aac",
  "audio/x-m4a",
] as const;

/** Emoji offered in the message action sheet (any single emoji <=32 chars is accepted by the RPC). */
export const CHAT_QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;
