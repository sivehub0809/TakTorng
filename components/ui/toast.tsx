"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { cn } from "@/lib/cn";

interface ToastProps {
  message: string;
  onDismiss: () => void;
  duration?: number;
  /** Extra clearance for screens with a floating action button above the nav. */
  aboveFab?: boolean;
}

/** Small transient message (errors that should not interrupt with a dialog). */
export function Toast({ message, onDismiss, duration = 4000, aboveFab = false }: ToastProps) {
  // Render at the document root so backdrop-filter/transform ancestors (glass
  // headers, pushed screens) cannot become the containing block for the
  // viewport-fixed toast and push it off-screen.
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setPortalTarget(document.body);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [duration, onDismiss]);

  if (!portalTarget) return null;

  return createPortal(
    <div
      className={cn(
        "pointer-events-none fixed left-1/2 z-[60] w-full max-w-md -translate-x-1/2 px-4",
        aboveFab
          ? "bottom-[calc(9.5rem_+_env(safe-area-inset-bottom))]"
          : "bottom-[calc(5.5rem_+_env(safe-area-inset-bottom))]",
      )}
    >
      <div
        role="alert"
        className="toast-in glass-toast rounded-2xl px-4 py-3 text-center text-sm font-medium"
      >
        {message}
      </div>
    </div>,
    portalTarget,
  );
}
