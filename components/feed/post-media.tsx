"use client";

import { memo, useState } from "react";

import { PhotoViewer } from "@/components/feed/photo-viewer";
import { cn } from "@/lib/cn";
import { mediaBucket } from "@/lib/feed/media";
import { publicStorageUrl } from "@/lib/feed/storage";
import type { FeedMedia } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface PostMediaProps {
  media: FeedMedia[];
  authorName: string;
}

function gridClasses(count: number): string {
  if (count === 5) return "grid grid-cols-3 grid-rows-2";
  if (count === 1) return "grid grid-cols-1 grid-rows-1";
  if (count === 2) return "grid grid-cols-2 grid-rows-1";
  return "grid grid-cols-2 grid-rows-2";
}

function tileClasses(count: number, index: number): string {
  if (count === 3 && index === 0) return "row-span-2";
  if (count === 5 && index === 0) return "row-span-2";
  return "";
}

/**
 * Renders a post's attachments: up to 5 photos in a tappable grid that opens
 * the full-screen viewer at the tapped photo, or one inline video player.
 */
export const PostMedia = memo(function PostMedia({ media, authorName }: PostMediaProps) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);

  const video = media.find((item) => item.kind === "video") ?? null;
  const images = media.filter((item) => item.kind === "image");

  if (video) {
    const videoUrl = publicStorageUrl(mediaBucket("video"), video.path);
    if (!videoUrl) return null;
    return (
      <div className="mt-2.5 aspect-video w-full overflow-hidden rounded-2xl bg-viewer">
        <video
          src={videoUrl}
          controls
          playsInline
          preload="metadata"
          aria-label={t("post.videoAlt", { name: authorName })}
          className="h-full w-full object-contain"
        />
      </div>
    );
  }

  if (images.length === 0) return null;

  const count = images.length;

  return (
    <>
      <div
        className={cn(
          "mt-2.5 aspect-[4/3] w-full gap-1 overflow-hidden rounded-2xl bg-surface",
          gridClasses(count),
        )}
      >
        {images.map((image, index) => {
          const url = publicStorageUrl(mediaBucket("image"), image.path);
          if (!url) return null;
          const alt =
            count > 1
              ? t("post.photoAltIndexed", { index: index + 1, total: count, name: authorName })
              : t("post.imageAlt", { name: authorName });
          return (
            <button
              key={image.id}
              type="button"
              onClick={() => setViewerIndex(index)}
              aria-label={t("post.openPhoto", {
                index: index + 1,
                total: count,
                name: authorName,
              })}
              className={cn(
                "press relative block h-full w-full overflow-hidden bg-surface",
                tileClasses(count, index),
              )}
            >
              <img
                src={url}
                alt={alt}
                loading="lazy"
                decoding="async"
                draggable={false}
                className="h-full w-full object-cover"
              />
            </button>
          );
        })}
      </div>

      {viewerIndex !== null ? (
        <PhotoViewer
          images={images}
          initialIndex={viewerIndex}
          authorName={authorName}
          onClose={() => setViewerIndex(null)}
        />
      ) : null}
    </>
  );
});
