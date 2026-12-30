"use client";

import { memo, useEffect, useState } from "react";

import { cn } from "@/lib/cn";
import { AVATARS_BUCKET } from "@/lib/feed/constants";
import { avatarColorIndex, getInitials } from "@/lib/feed/format";
import { publicStorageUrl } from "@/lib/feed/storage";

interface AvatarProps {
  username: string;
  displayName: string;
  /** Storage path inside the avatars bucket (an absolute/blob/data URL is also accepted). */
  avatarUrl?: string | null;
  /** Rendered width and height in pixels. */
  size?: number;
  className?: string;
}

/**
 * Circular avatar: the uploaded photo when present, otherwise initials on a
 * token background color picked deterministically from the username. The
 * image is lazy-loaded and falls back to initials if it fails.
 */
export const Avatar = memo(function Avatar({
  username,
  displayName,
  avatarUrl,
  size = 40,
  className,
}: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const src =
    avatarUrl && /^(https?:|blob:|data:)/i.test(avatarUrl)
      ? avatarUrl
      : publicStorageUrl(AVATARS_BUCKET, avatarUrl);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const showImage = Boolean(src) && !failed;
  const colorIndex = avatarColorIndex(username || displayName) + 1;

  return (
    <span
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        ...(showImage ? {} : { backgroundColor: `var(--avatar-${colorIndex})` }),
      }}
      className={cn(
        "flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-surface text-avatar-foreground",
        className,
      )}
    >
      {showImage ? (
        <img
          src={src as string}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span
          style={{ fontSize: Math.max(11, Math.round(size * 0.36)) }}
          className="font-semibold leading-none tracking-tight"
        >
          {getInitials(displayName, username)}
        </span>
      )}
    </span>
  );
});
