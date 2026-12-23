"use client";

import { useEffect, useRef, useState, type TouchEvent } from "react";
import { createPortal } from "react-dom";

import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "@/components/ui/icons";
import { POST_IMAGES_BUCKET } from "@/lib/feed/constants";
import { publicStorageUrl } from "@/lib/feed/storage";
import type { FeedMedia } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface PhotoViewerProps {
  images: FeedMedia[];
  initialIndex: number;
  authorName: string;
  onClose: () => void;
}

const SWIPE_THRESHOLD_PX = 48;

/**
 * Full-screen photo viewer: swipe or arrow buttons between photos, counter in
 * the header, Escape/close button to dismiss. Slides move with transform only
 * (200ms; instant under reduced motion). Mounted only while open.
 */
export function PhotoViewer({ images, initialIndex, authorName, onClose }: PhotoViewerProps) {
  const count = images.length;
  const [index, setIndex] = useState(() =>
    Math.max(0, Math.min(initialIndex, Math.max(0, count - 1))),
  );

  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  onCloseRef.current = onClose;

  // Lock the page behind the viewer; move focus to the close button and
  // restore the previously focused control when the viewer closes.
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, []);

  // Capture phase so Escape/arrows are handled by the viewer only and never
  // reach the post screen or sheet underneath.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        setIndex((current) => Math.max(0, current - 1));
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        setIndex((current) => Math.min(count - 1, current + 1));
      }
    }

    document.addEventListener("keydown", handleKeyDown, true);
    return () => document.removeEventListener("keydown", handleKeyDown, true);
  }, [count]);

  function handleTouchStart(event: TouchEvent<HTMLDivElement>) {
    const touch = event.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }

  function handleTouchEnd(event: TouchEvent<HTMLDivElement>) {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = event.changedTouches[0];
    if (!start || !touch) return;

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) return;

    if (dx < 0) setIndex((current) => Math.min(count - 1, current + 1));
    else setIndex((current) => Math.max(0, current - 1));
  }

  if (count === 0) return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("viewer.label")}
      className="viewer-in fixed inset-0 z-50 flex flex-col bg-viewer text-viewer-foreground"
    >
      <header className="relative flex h-14 shrink-0 items-center justify-center px-14">
        <span
          aria-live="polite"
          className="text-sm font-medium tabular-nums text-viewer-foreground/80"
        >
          {t("viewer.counter", { current: index + 1, total: count })}
        </span>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t("viewer.close")}
          className="press absolute top-1.5 right-2 flex h-11 w-11 items-center justify-center rounded-full text-viewer-foreground hover:bg-viewer-foreground/10"
        >
          <XIcon className="h-6 w-6" />
        </button>
      </header>

      <div
        className="relative flex-1 touch-pan-y overflow-hidden"
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
      >
        <div
          className="viewer-track flex h-full w-full"
          style={{ transform: `translateX(-${index * 100}%)` }}
        >
          {images.map((image, imageIndex) => {
            const url = publicStorageUrl(POST_IMAGES_BUCKET, image.path);
            const active = imageIndex === index;
            return (
              <div
                key={image.id}
                aria-hidden={active ? undefined : true}
                className="flex h-full w-full shrink-0 items-center justify-center px-3"
              >
                {url ? (
                  <img
                    src={url}
                    alt={t("viewer.photoAlt", {
                      index: imageIndex + 1,
                      total: count,
                      name: authorName,
                    })}
                    draggable={false}
                    className="max-h-full max-w-full object-contain select-none"
                  />
                ) : null}
              </div>
            );
          })}
        </div>

        {count > 1 ? (
          <>
            <button
              type="button"
              onClick={() => setIndex((current) => Math.max(0, current - 1))}
              disabled={index === 0}
              aria-label={t("viewer.previous")}
              className="press absolute top-1/2 left-2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-viewer-foreground/10 text-viewer-foreground hover:bg-viewer-foreground/20 disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronLeftIcon className="h-6 w-6" />
            </button>
            <button
              type="button"
              onClick={() => setIndex((current) => Math.min(count - 1, current + 1))}
              disabled={index === count - 1}
              aria-label={t("viewer.next")}
              className="press absolute top-1/2 right-2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-viewer-foreground/10 text-viewer-foreground hover:bg-viewer-foreground/20 disabled:pointer-events-none disabled:opacity-30"
            >
              <ChevronRightIcon className="h-6 w-6" />
            </button>
          </>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
