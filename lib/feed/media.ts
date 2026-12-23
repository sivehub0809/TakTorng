import { POST_IMAGES_BUCKET, POST_VIDEOS_BUCKET } from "./constants";
import type { FeedMedia, FeedMediaKind } from "./types";

export function mediaBucket(kind: FeedMediaKind): string {
  return kind === "video" ? POST_VIDEOS_BUCKET : POST_IMAGES_BUCKET;
}

/**
 * Normalizes the media array returned by get_feed()/create_post() (jsonb with
 * `path`) or by an embedded post_media select (columns with `storage_path`).
 * Unknown/invalid entries are dropped and rows are ordered by position.
 */
export function normalizeMedia(raw: unknown): FeedMedia[] {
  if (!Array.isArray(raw)) return [];

  const items: FeedMedia[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const row = entry as Record<string, unknown>;
    const id = typeof row.id === "string" ? row.id : "";
    const kind = row.kind === "video" ? "video" : row.kind === "image" ? "image" : null;
    const path =
      typeof row.path === "string"
        ? row.path
        : typeof row.storage_path === "string"
          ? row.storage_path
          : "";
    const position = typeof row.position === "number" ? row.position : Number(row.position);
    if (!id || !kind || !path || !Number.isFinite(position)) continue;
    items.push({ id, kind, path, position });
  }

  return items.sort((a, b) => a.position - b.position);
}
