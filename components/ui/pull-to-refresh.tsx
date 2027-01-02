"use client";

import { useEffect, useRef, useState } from "react";

import { ArrowDownIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

const MAX_PULL = 88;
const THRESHOLD = 62;
const RESISTANCE = 0.45;

interface PullToRefreshProps {
  onRefresh: () => Promise<void> | void;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * App-style pull-to-refresh on window scroll. Only starts at the very top of a
 * page with a single downward touch; horizontal swipes, inputs and open sheets
 * are ignored. Indicator movement is written straight to the DOM (transform +
 * opacity only) while dragging so the screen itself never re-renders per move.
 */
export function PullToRefresh({ onRefresh }: PullToRefreshProps) {
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  const indicatorRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLSpanElement>(null);
  const iconRef = useRef<HTMLSpanElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  useEffect(() => {
    let startX = 0;
    let startY = 0;
    let active = false;
    let axis: "v" | "h" | null = null;
    let offset = 0;
    let armed = false;

    const setIndicator = (
      nextOffset: number,
      opacity: number,
      label: string,
      dragging: boolean,
      nextArmed: boolean,
    ) => {
      const node = indicatorRef.current;
      if (!node) return;
      node.dataset.dragging = dragging ? "true" : "false";
      node.dataset.ready = nextArmed ? "true" : "false";
      node.style.transform = `translate(-50%, ${(-16 + nextOffset).toFixed(1)}px)`;
      node.style.opacity = opacity.toFixed(2);
      if (textRef.current) textRef.current.textContent = label;
      if (statusRef.current) statusRef.current.textContent = label;
      if (iconRef.current) {
        iconRef.current.dataset.flipped = nextArmed || nextOffset > THRESHOLD * 0.6 ? "true" : "false";
      }
    };

    const resetIndicator = () => {
      offset = 0;
      armed = false;
      setIndicator(0, 0, "", false, false);
    };

    const onTouchStart = (event: TouchEvent) => {
      if (refreshingRef.current) return;
      if (event.touches.length !== 1) {
        active = false;
        return;
      }
      if (window.scrollY > 0) return;
      const target = event.target;
      if (target instanceof Element) {
        if (
          target.closest(
            'input, textarea, select, [contenteditable="true"], [data-pull-ignore="true"], [role="dialog"]',
          )
        ) {
          active = false;
          return;
        }
      }
      const touch = event.touches[0];
      startX = touch.clientX;
      startY = touch.clientY;
      active = true;
      axis = null;
      offset = 0;
      armed = false;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!active || refreshingRef.current) return;
      if (event.touches.length !== 1) {
        active = false;
        resetIndicator();
        return;
      }
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!axis) {
        if (Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
        if (dy <= 0 && Math.abs(dy) >= Math.abs(dx)) {
          active = false;
          return;
        }
        if (Math.abs(dx) > Math.abs(dy)) {
          axis = "h";
          active = false;
          return;
        }
        axis = "v";
      }

      if (axis !== "v") return;
      if (window.scrollY > 0) {
        active = false;
        resetIndicator();
        return;
      }
      if (dy <= 0) {
        offset = 0;
        armed = false;
        setIndicator(0, 0, "", true, false);
        return;
      }

      if (event.cancelable) event.preventDefault();
      offset = Math.min(MAX_PULL, dy * RESISTANCE);
      const nextArmed = offset >= THRESHOLD;
      if (nextArmed !== armed) armed = nextArmed;
      const label = armed ? t("pull.release") : t("pull.pull");
      const opacity = Math.min(1, 0.35 + offset / 64);
      setIndicator(offset, opacity, label, true, armed);
    };

    const finish = (cancelled: boolean) => {
      if (!active) return;
      active = false;
      const shouldRefresh = !cancelled && axis === "v" && offset >= THRESHOLD;
      axis = null;
      if (!shouldRefresh) {
        resetIndicator();
        return;
      }

      refreshingRef.current = true;
      setRefreshing(true);
      offset = 44;
      setIndicator(offset, 1, t("pull.refreshing"), false, false);
      void (async () => {
        try {
          await onRefreshRef.current();
        } catch {
          // The screen's refresh handler reports its own errors.
        } finally {
          refreshingRef.current = false;
          setRefreshing(false);
          // Let the browser paint the refreshing state before sliding back.
          window.setTimeout(() => {
            if (!refreshingRef.current) resetIndicator();
          }, prefersReducedMotion() ? 0 : 260);
        }
      })();
    };

    const onTouchEnd = () => finish(false);
    const onTouchCancel = () => finish(true);

    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
    };
  }, []);

  return (
    <>
      <div
        ref={indicatorRef}
        aria-hidden="true"
        data-pull-to-refresh="true"
        data-refreshing={refreshing ? "true" : "false"}
        data-dragging="false"
        data-ready="false"
        style={{ opacity: 0, transform: "translate(-50%, -16px)" }}
        className="ptr-indicator glass-panel pointer-events-none fixed top-[calc(3.75rem+env(safe-area-inset-top))] left-1/2 z-30 flex h-10 items-center gap-2 rounded-full px-3.5 text-xs font-semibold text-foreground"
      >
        <span
          ref={iconRef}
          data-flipped="false"
          className="ptr-arrow flex h-4 w-4 items-center justify-center"
        >
          {refreshing ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent motion-reduce:animate-none" />
          ) : (
            <ArrowDownIcon className="h-4 w-4" />
          )}
        </span>
        <span ref={textRef} />
      </div>
      <span ref={statusRef} role="status" aria-live="polite" className="sr-only" />
    </>
  );
}
