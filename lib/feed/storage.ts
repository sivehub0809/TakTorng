import { getSupabaseConfig } from "@/lib/supabase/config";

import { ALLOWED_IMAGE_TYPES } from "./constants";

export type ImageValidationError = "feed.imageTypeError" | "feed.imageSizeError";

export function isAllowedImageType(type: string): boolean {
  return (ALLOWED_IMAGE_TYPES as readonly string[]).includes(type);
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
