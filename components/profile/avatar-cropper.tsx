"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createPortal } from "react-dom";

import { ActionButton } from "@/components/ui/action-button";
import { FormMessage } from "@/components/ui/form-message";
import { t } from "@/lib/i18n";

const OUTPUT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

interface AvatarCropperProps {
  /** Object URL of the selected file (owned and revoked by the parent). */
  sourceUrl: string;
  fileName: string;
  onCancel: () => void;
  onApply: (file: File) => Promise<boolean> | boolean;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Full-screen 1:1 avatar cropper: drag to reposition, slider (or +/- keys) to
 * zoom, then export a 512x512 JPEG to the parent for the existing avatar
 * upload. Only the crop viewport is shown so what you see is exactly what is
 * uploaded. Uses pointer capture, so touch dragging works without page scroll.
 */
export function AvatarCropper({
  sourceUrl,
  fileName,
  onCancel,
  onApply,
}: AvatarCropperProps) {
  const titleId = useId();
  const zoomId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;

  const [natural, setNatural] = useState<{ width: number; height: number } | null>(null);
  const [viewport, setViewport] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [applying, setApplying] = useState(false);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Track the square viewport so crop math matches the rendered size.
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;

    const measure = () => {
      const rect = node.getBoundingClientRect();
      setViewport(Math.round(Math.min(rect.width, rect.height)));
    };
    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // Lock the page, focus the crop area, close on Escape (captured before the
  // edit-profile sheet's own Escape handler) and keep Tab inside the cropper.
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    viewportRef.current?.focus({ preventScroll: true });

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.getClientRects().length > 0);
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !dialog.contains(active))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.body.style.overflow = previous;
      document.removeEventListener("keydown", onKeyDown, true);
      if (
        previousFocus &&
        previousFocus.isConnected &&
        previousFocus.getClientRects().length > 0 &&
        !(previousFocus instanceof HTMLInputElement && previousFocus.type === "file")
      ) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  const base = natural && viewport > 0
    ? (() => {
        const cover = Math.max(viewport / natural.width, viewport / natural.height);
        return {
          width: natural.width * cover,
          height: natural.height * cover,
        };
      })()
    : null;

  const clampOffset = useCallback(
    (x: number, y: number, nextZoom: number) => {
      if (!base) return { x: 0, y: 0 };
      const maxX = Math.max(0, (base.width * nextZoom - viewport) / 2);
      const maxY = Math.max(0, (base.height * nextZoom - viewport) / 2);
      return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) };
    },
    [base, viewport],
  );

  function changeZoom(nextZoom: number) {
    const bounded = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    setZoom(bounded);
    setOffset((prev) => clampOffset(prev.x, prev.y, bounded));
    setApplyError(null);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!base || applying) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
    };
    setDragging(true);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const nextX = drag.originX + (event.clientX - drag.startX);
    const nextY = drag.originY + (event.clientY - drag.startY);
    setOffset(clampOffset(nextX, nextY, zoom));
  }

  function endDrag(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
      setDragging(false);
    }
  }

  function handleViewportKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (applying || !base) return;
    const step = event.shiftKey ? 24 : 10;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setOffset((prev) => clampOffset(prev.x + step, prev.y, zoom));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setOffset((prev) => clampOffset(prev.x - step, prev.y, zoom));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setOffset((prev) => clampOffset(prev.x, prev.y + step, zoom));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setOffset((prev) => clampOffset(prev.x, prev.y - step, zoom));
    } else if (event.key === "+" || event.key === "=") {
      event.preventDefault();
      changeZoom(zoom + 0.1);
    } else if (event.key === "-" || event.key === "_") {
      event.preventDefault();
      changeZoom(zoom - 0.1);
    }
  }

  async function handleApply() {
    if (applying || !base || !natural || viewport <= 0) return;
    const image = imageRef.current;
    if (!image) return;

    setApplying(true);
    setApplyError(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = OUTPUT_SIZE;
      canvas.height = OUTPUT_SIZE;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");

      // Match the visible square: displayed size is base * zoom, shifted by
      // offset around the viewport center. Fill transparency with the app's
      // background color because the upload is a JPEG.
      const displayWidth = base.width * zoom;
      const displayHeight = base.height * zoom;
      const left = viewport / 2 + offset.x - displayWidth / 2;
      const top = viewport / 2 + offset.y - displayHeight / 2;
      const sourceX = ((0 - left) / displayWidth) * natural.width;
      const sourceY = ((0 - top) / displayHeight) * natural.height;
      const sourceSize = (viewport / displayWidth) * natural.width;

      const background =
        getComputedStyle(document.documentElement).getPropertyValue("--background").trim() ||
        "black";
      context.fillStyle = background;
      context.fillRect(0, 0, OUTPUT_SIZE, OUTPUT_SIZE);
      context.imageSmoothingEnabled = true;
      context.imageSmoothingQuality = "high";
      context.drawImage(
        image,
        sourceX,
        sourceY,
        sourceSize,
        sourceSize,
        0,
        0,
        OUTPUT_SIZE,
        OUTPUT_SIZE,
      );

      const blob = await new Promise<Blob | null>((resolve) => {
        canvas.toBlob(resolve, "image/jpeg", 0.9);
      });
      if (!blob) throw new Error("Could not encode photo");

      const baseName = fileName.replace(/\.[^.]+$/, "") || "avatar";
      const cropped = new File([blob], `${baseName}.jpg`, { type: "image/jpeg" });
      const ok = await onApply(cropped);
      if (!mountedRef.current) return;
      if (!ok) setApplyError(t("profile.cropApplyError"));
    } catch {
      if (mountedRef.current) setApplyError(t("profile.cropLoadError"));
    } finally {
      if (mountedRef.current) setApplying(false);
    }
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      data-avatar-cropper="true"
      className="fixed inset-0 z-[60] mx-auto flex h-dvh w-full max-w-md flex-col bg-background text-foreground"
    >
      <header className="grid h-14 shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-b border-border/60 px-2">
        <button
          type="button"
          onClick={onCancel}
          disabled={applying}
          className="press inline-flex h-11 items-center rounded-full px-3 text-sm font-medium text-muted hover:text-foreground disabled:opacity-50"
        >
          {t("profile.cropCancel")}
        </button>
        <h2 id={titleId} className="truncate text-center text-base font-bold tracking-tight">
          {t("profile.cropLabel")}
        </h2>
        <span aria-hidden="true" className="h-11 w-11" />
      </header>

      <div className="flex flex-1 flex-col items-center justify-center gap-4 overflow-y-auto px-5 py-5">
        <div
          ref={viewportRef}
          role="application"
          aria-label={t("profile.cropHint")}
          tabIndex={0}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={endDrag}
          onPointerCancel={endDrag}
          onKeyDown={handleViewportKeyDown}
          className="relative aspect-square w-full max-w-[min(76vw,19rem)] touch-none overflow-hidden rounded-full bg-surface ring-1 ring-border outline-none select-none focus-visible:ring-2 focus-visible:ring-ring"
          style={{ cursor: dragging ? "grabbing" : "grab" }}
        >
          {loadFailed ? (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-danger">
              {t("profile.cropLoadError")}
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imageRef}
              src={sourceUrl}
              alt=""
              draggable={false}
              onLoad={(event) => {
                const el = event.currentTarget;
                setNatural({ width: el.naturalWidth, height: el.naturalHeight });
                setOffset({ x: 0, y: 0 });
                setZoom(1);
              }}
              onError={() => setLoadFailed(true)}
              className="pointer-events-none absolute top-1/2 left-1/2 max-w-none select-none"
              style={
                base
                  ? {
                      width: `${base.width}px`,
                      height: `${base.height}px`,
                      transform: `translate(calc(-50% + ${offset.x}px), calc(-50% + ${offset.y}px)) scale(${zoom})`,
                      willChange: "transform",
                    }
                  : { width: "100%", height: "100%", objectFit: "cover" }
              }
            />
          )}
          {!natural && !loadFailed ? (
            <div
              aria-hidden="true"
              className="absolute inset-0 animate-pulse bg-surface motion-reduce:animate-none"
            />
          ) : null}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-full ring-1 ring-glass-border ring-inset"
          />
        </div>

        <p className="max-w-xs text-center text-sm leading-snug text-muted">
          {t("profile.cropHint")}
        </p>

        <div className="flex w-full max-w-xs items-center gap-3">
          <span aria-hidden="true" className="text-xs text-muted">
            1×
          </span>
          <label htmlFor={zoomId} className="sr-only">
            {t("profile.cropZoom")}
          </label>
          <input
            id={zoomId}
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={0.01}
            value={zoom}
            disabled={!base || applying}
            onChange={(event) => changeZoom(Number(event.target.value))}
            className="h-11 flex-1 accent-[var(--primary)] disabled:opacity-50"
          />
          <span aria-hidden="true" className="text-xs text-muted">
            {MAX_ZOOM}×
          </span>
        </div>

        {applyError ? <FormMessage tone="error">{applyError}</FormMessage> : null}
      </div>

      <div className="shrink-0 border-t border-border/60 px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <ActionButton
          type="button"
          onClick={handleApply}
          loading={applying}
          loadingText={t("profile.cropApplying")}
          disabled={!base || loadFailed}
        >
          {t("profile.cropApply")}
        </ActionButton>
      </div>
    </div>,
    document.body,
  );
}
