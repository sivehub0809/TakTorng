"use client";

import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

interface LogoProps {
  /** Rendered width and height in pixels. */
  size?: number;
  className?: string;
}

/**
 * Brand mark. Always reads /logo.svg from /public.
 * If that file is missing or fails to load, a neutral placeholder box of the
 * same size is rendered instead — nothing is drawn in its place.
 */
export function Logo({ size = 96, className }: LogoProps) {
  const [failed, setFailed] = useState(false);
  const imageRef = useRef<HTMLImageElement>(null);
  const brand = t("app.name");

  // The image may have failed before hydration attached onError; check once on mount.
  useEffect(() => {
    const image = imageRef.current;
    if (image && image.complete && image.naturalWidth === 0) {
      setFailed(true);
    }
  }, []);

  if (failed) {
    return (
      <span
        role="img"
        aria-label={brand}
        style={{ width: size, height: size }}
        className={cn("block shrink-0 rounded-2xl border border-border bg-surface", className)}
      />
    );
  }

  return (
    <img
      ref={imageRef}
      src="/logo.svg"
      alt={brand}
      width={size}
      height={size}
      draggable={false}
      onError={() => setFailed(true)}
      style={{ width: size, height: size }}
      className={cn("block shrink-0 select-none object-contain", className)}
    />
  );
}
