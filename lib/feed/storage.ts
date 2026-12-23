import type { SupabaseClient } from "@supabase/supabase-js";

import { getSupabaseConfig } from "@/lib/supabase/config";

import {
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  POST_IMAGES_BUCKET,
  POST_VIDEOS_BUCKET,
} from "./constants";
import type { FeedMedia } from "./types";

export type ImageValidationError = "feed.imageTypeError" | "feed.imageSizeError";
export type VideoValidationError = "feed.videoTypeError" | "feed.videoSizeError";

export function isAllowedImageType(type: string): boolean {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(type);
}

export function isAllowedVideoType(type: string): boolean {
  return (ALLOWED_VIDEO_TYPES as readonly string[]).includes(type);
}

/** Client-side pre-check; Storage and the database enforce the same limits. */
export function validateImageFile(
  file: { type: string; size: number },
  maxBytes: number,
): ImageValidationError | null {
  if (!isAllowedImageType(file.type)) return "feed.imageTypeError";
  if (file.size <= 0 || file.size > maxBytes) return "feed.imageSizeError";
  return null;
}

/** Client-side pre-check for videos; Storage enforces the same limits. */
export function validateVideoFile(
  file: { type: string; size: number },
  maxBytes: number,
): VideoValidationError | null {
  if (!isAllowedVideoType(file.type)) return "feed.videoTypeError";
  if (file.size <= 0 || file.size > maxBytes) return "feed.videoSizeError";
  return null;
}

export function imageExtensionForType(type: string): string {
  switch (type) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
}

export function videoExtensionForType(type: string): string {
  switch (type) {
    case "video/webm":
      return "webm";
    default:
      return "mp4";
  }
}

/** Public URL for a file in a public Storage bucket (segments are URL-encoded). */
export function publicStorageUrl(bucket: string, path: string | null | undefined): string | null {
  if (!path) return null;
  const config = getSupabaseConfig();
  if (!config) return null;
  const safePath = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${config.url.replace(/\/+$/, "")}/storage/v1/object/public/${bucket}/${safePath}`;
}

/**
 * Removes the stored files of a post after its row was deleted. Supabase
 * Storage files are deleted through the Storage API, never by deleting SQL
 * rows. Failures are swallowed: the post is already gone and any leftover file
 * can only sit in the caller's own folder.
 */
export async function deleteMediaFiles(
  supabase: SupabaseClient,
  media: Pick<FeedMedia, "kind" | "path">[],
): Promise<void> {
  const images = media.filter((item) => item.kind === "image").map((item) => item.path);
  const videos = media.filter((item) => item.kind === "video").map((item) => item.path);
  const removals: Promise<unknown>[] = [];
  if (images.length > 0) {
    removals.push(supabase.storage.from(POST_IMAGES_BUCKET).remove(images));
  }
  if (videos.length > 0) {
    removals.push(supabase.storage.from(POST_VIDEOS_BUCKET).remove(videos));
  }
  await Promise.allSettled(removals);
}
