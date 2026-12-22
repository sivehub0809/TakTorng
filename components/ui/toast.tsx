"use client";

import { useEffect } from "react";

interface ToastProps {
  message: string;
  onDismiss: () => void;
  duration?: number;
}

/** Small transient message (errors that should not interrupt with a dialog). */
export function Toast({ message, onDismiss, duration = 4000 }: ToastProps) {
  useEffect(() => {
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [duration, onDismiss]);

  return (
    <div className="pointer-events-none fixed bottom-[calc(88px_+_env(safe-area-inset-bottom))] left-1/2 z-[60] w-full max-w-md -translate-x-1/2 px-4">
      <div
        role="alert"
        className="toast-in rounded-2xl bg-foreground px-4 py-3 text-center text-sm font-medium text-background"
      >
        {message}
      </div>
    </div>
  );
}
