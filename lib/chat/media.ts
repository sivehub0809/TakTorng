import type { SupabaseClient } from "@supabase/supabase-js";

import type { MessageKey } from "@/lib/i18n";

import {
  CHAT_AUDIO_MAX_BYTES,
  CHAT_AUDIO_TYPES,
  CHAT_IMAGE_MAX_BYTES,
  CHAT_IMAGE_TYPES,
  CHAT_MEDIA_BUCKET,
  CHAT_MEDIA_URL_TTL_SECONDS,
  CHAT_VIDEO_MAX_BYTES,
  CHAT_VIDEO_TYPES,
} from "./constants";
import type { ChatMessageKind } from "./types";

export type MediaValidation =
  | { ok: true; kind: ChatMessageKind; mime: string }
  | { ok: false; errorKey: MessageKey };

/** Base MIME type without codecs parameters. */
export function baseMime(mime: string): string {
  return (mime || "").split(";")[0].trim().toLowerCase();
}

const IMAGE_SET = new Set<string>(CHAT_IMAGE_TYPES);
const VIDEO_SET = new Set<string>(CHAT_VIDEO_TYPES);
const AUDIO_SET = new Set<string>(CHAT_AUDIO_TYPES);

export function kindForMime(mime: string): ChatMessageKind | null {
  const base = baseMime(mime);
  if (IMAGE_SET.has(base)) return "image";
  if (VIDEO_SET.has(base)) return "video";
  if (AUDIO_SET.has(base)) return "audio";
  return null;
}

/** Validate a picked photo/video against bucket accepted types and size limits. */
export function validateMediaFile(file: File, expected: "image" | "video"): MediaValidation {
  const mime = baseMime(file.type);
  const kind = kindForMime(mime);

  if (expected === "image") {
    if (kind !== "image") return { ok: false, errorKey: "chat.errorImageType" };
    if (file.size > CHAT_IMAGE_MAX_BYTES) return { ok: false, errorKey: "chat.errorImageTooLarge" };
    return { ok: true, kind: "image", mime };
  }

  if (kind !== "video") return { ok: false, errorKey: "chat.errorVideoType" };
  if (file.size > CHAT_VIDEO_MAX_BYTES) return { ok: false, errorKey: "chat.errorVideoTooLarge" };
  return { ok: true, kind: "video", mime };
}

export function validateAudioBlob(blob: Blob, mime: string): MediaValidation {
  const base = baseMime(mime);
  if (kindForMime(base) !== "audio") return { ok: false, errorKey: "chat.errorVoice" };
  if (blob.size > CHAT_AUDIO_MAX_BYTES) return { ok: false, errorKey: "chat.errorVoiceTooLarge" };
  return { ok: true, kind: "audio", mime: base };
}

const EXTENSION_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/x-m4a": "m4a",
};

export function extensionForMime(mime: string): string {
  return EXTENSION_BY_MIME[baseMime(mime)] ?? "bin";
}

/** Deterministic storage path for one optimistic message; retries overwrite the same object. */
export function mediaStoragePath(
  conversationId: string,
  userId: string,
  clientId: string,
  mime: string,
): string {
  return `${conversationId}/${userId}/${clientId}.${extensionForMime(mime)}`;
}

/** Upload one media blob/file into the private chat-media bucket. */
export async function uploadChatMedia(
  supabase: SupabaseClient,
  path: string,
  file: File,
): Promise<void> {
  const { error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).upload(path, file, {
    upsert: true,
    contentType: baseMime(file.type) || "application/octet-stream",
    cacheControl: "3600",
  });
  if (error) throw error;
}

/** Best-effort delete of a stored chat media object (used after deleting a message). */
export async function removeChatMedia(
  supabase: SupabaseClient,
  path: string,
): Promise<void> {
  try {
    await supabase.storage.from(CHAT_MEDIA_BUCKET).remove([path]);
  } catch {
    // The message is already deleted; an orphaned object is not user-visible.
  }
}

interface CachedUrl {
  url: string;
  expiresAt: number;
  promise?: Promise<string>;
}

const signedUrlCache = new Map<string, CachedUrl>();

/**
 * Resolve and cache a signed URL for a private chat media object. Concurrent
 * callers for the same path share one request; failures are evicted so a
 * retry can succeed later.
 */
export async function getSignedMediaUrl(
  supabase: SupabaseClient,
  path: string,
): Promise<string> {
  const now = Date.now();
  const cached = signedUrlCache.get(path);
  if (cached) {
    if (cached.promise) return cached.promise;
    if (cached.expiresAt - 60_000 > now) return cached.url;
  }

  const promise = (async () => {
    const { data, error } = await supabase.storage
      .from(CHAT_MEDIA_BUCKET)
      .createSignedUrl(path, CHAT_MEDIA_URL_TTL_SECONDS);
    if (error || !data?.signedUrl) throw error ?? new Error("Media URL was not created");
    signedUrlCache.set(path, {
      url: data.signedUrl,
      expiresAt: Date.now() + CHAT_MEDIA_URL_TTL_SECONDS * 1000,
    });
    return data.signedUrl;
  })();

  signedUrlCache.set(path, { url: "", expiresAt: 0, promise });
  try {
    return await promise;
  } catch (error) {
    signedUrlCache.delete(path);
    throw error;
  }
}
