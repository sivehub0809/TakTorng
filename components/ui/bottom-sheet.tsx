"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { XIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

const EXIT_MS = 220;

function prefersReducedMotion(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** While busy (e.g. saving), backdrop, Escape and the close button are inert. */
  busy?: boolean;
  children: ReactNode;
}

/**
 * Telegram-style bottom sheet: drag handle, tap outside / Escape to close,
 * enter and exit animation on transform/opacity only (<= 220ms).
 */
export function BottomSheet({ open, onClose, title, busy = false, children }: BottomSheetProps) {
  const [rendered, setRendered] = useState(false);
  const [closing, setClosing] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  const busyRef = useRef(busy);
  const focusedRef = useRef(false);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  onCloseRef.current = onClose;
  busyRef.current = busy;

  // Mount when opened; keep mounted through the short exit animation.
  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;

    if (prefersReducedMotion()) {
      setRendered(false);
      setClosing(false);
      return;
    }

    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  // Lock the page behind the sheet while it is mounted.
  useEffect(() => {
    if (!rendered) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [rendered]);

  // Move focus into the dialog on open, restore it once the sheet is gone.
  useEffect(() => {
    if (rendered && !closing) {
      if (focusedRef.current) return;
      focusedRef.current = true;
      const active = document.activeElement;
      previouslyFocusedRef.current = active instanceof HTMLElement ? active : null;
      const frame = window.requestAnimationFrame(() => {
        panelRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }

    if (!rendered && focusedRef.current) {
      focusedRef.current = false;
      previouslyFocusedRef.current?.focus?.({ preventScroll: true });
      previouslyFocusedRef.current = null;
    }
  }, [rendered, closing]);

  // Escape closes (unless busy); Tab stays inside the sheet.
  useEffect(() => {
    if (!rendered || closing) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (busyRef.current) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const panel = panelRef.current;
      if (!panel) return;

      const focusable = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.getClientRects().length > 0);

      if (focusable.length === 0) {
        event.preventDefault();
        panel.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;

      if (event.shiftKey && (active === first || active === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [rendered, closing]);

  const handleBackdrop = useCallback(() => {
    if (busyRef.current) return;
    onCloseRef.current();
  }, []);

  if (!rendered) return null;

  const state = closing ? "closing" : "open";

  return createPortal(
    <>
      <div
        aria-hidden="true"
        data-state={state}
        onClick={handleBackdrop}
        className="sheet-backdrop fixed inset-0 z-40 bg-scrim"
      />
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-50 mx-auto flex w-full max-w-md justify-center">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-state={state}
          tabIndex={-1}
          className="sheet-panel pointer-events-auto max-h-[88dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl bg-background px-4 pt-2.5 pb-[calc(1rem_+_env(safe-area-inset-bottom))] text-foreground outline-none"
        >
          <div aria-hidden="true" className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-border" />
          <div className="relative flex min-h-11 items-center justify-center px-12">
            <h2 id={titleId} className="text-center text-base font-bold tracking-tight text-foreground">
              {title}
            </h2>
            <button
              type="button"
              onClick={handleBackdrop}
              disabled={busy}
              aria-label={t("common.close")}
              className="press absolute top-0 right-0 flex h-11 w-11 items-center justify-center rounded-full text-muted hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
            >
              <XIcon className="h-5 w-5" />
            </button>
          </div>
          <div className="pt-2">{children}</div>
        </div>
      </div>
    </>,
    document.body,
  );
}
