"use client";

import { useEffect, useState } from "react";

import { avatarColorIndex, getInitials } from "@/lib/feed/format";
import { cn } from "@/lib/cn";

interface AvatarProps {
  username: string;
  displayName: string;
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
export function Avatar({ username, displayName, avatarUrl, size = 40, className }: AvatarProps) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  const showImage = Boolean(avatarUrl) && !failed;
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
          src={avatarUrl as string}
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
}
