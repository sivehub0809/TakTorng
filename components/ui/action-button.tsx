"use client";

import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/cn";

interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  loading?: boolean;
  /** Label shown next to the spinner while the action runs. */
  loadingText?: string;
  variant?: "primary" | "secondary" | "danger";
  children: ReactNode;
}

/**
 * Full-width pill button, 48px tall.
 * States: idle, loading (spinner + label, disabled), disabled, pressed (scale 0.97).
 */
export function ActionButton({
  loading = false,
  loadingText,
  variant = "primary",
  children,
  className,
  disabled,
  type = "button",
  ...props
}: ActionButtonProps) {
  return (
    <button
      {...props}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "press flex h-12 w-full shrink-0 items-center justify-center gap-2 rounded-full px-6 text-base font-semibold select-none disabled:cursor-not-allowed disabled:opacity-60",
        variant === "primary"
          ? "bg-primary text-primary-foreground hover:bg-primary-hover"
          : variant === "danger"
            ? "bg-danger text-danger-foreground hover:bg-danger/90"
            : "border border-border bg-background text-foreground hover:bg-surface",
        className,
      )}
    >
      {loading ? (
        <>
          <span
            aria-hidden="true"
            className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
          />
          <span>{loadingText ?? children}</span>
        </>
      ) : (
        children
      )}
    </button>
  );
}
