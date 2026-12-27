"use client";

import type { InputHTMLAttributes, ReactNode } from "react";

import { cn } from "@/lib/cn";

export type HintTone = "muted" | "success" | "danger";

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "id"> {
  id: string;
  label: string;
  /** Inline error shown directly under the field. Takes precedence over hint. */
  error?: string | null;
  /** Inline helper / status text shown directly under the field. */
  hint?: ReactNode;
  hintTone?: HintTone;
  /** Optional element rendered inside the pill on the right (e.g. eye toggle). */
  trailing?: ReactNode;
}

const toneClass: Record<HintTone, string> = {
  muted: "text-muted",
  success: "text-success",
  danger: "text-danger",
};

/**
 * Pill-shaped text input (48px tall, 16px text) with a label and an inline
 * message slot underneath. Nothing is ever shown in a browser alert.
 */
export function TextField({
  id,
  label,
  error,
  hint,
  hintTone = "muted",
  trailing,
  className,
  ...props
}: TextFieldProps) {
  const messageId = `${id}-message`;
  const message = error ?? hint;
  const tone: HintTone = error ? "danger" : hintTone;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="px-1 text-sm font-medium text-foreground">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          aria-invalid={error ? true : undefined}
          aria-describedby={message ? messageId : undefined}
          className={cn(
            "glass-field h-12 w-full rounded-full border px-5 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none focus-visible:outline-none disabled:opacity-60",
            error ? "border-danger" : "border-field-border",
            trailing ? "pr-14" : undefined,
            className,
          )}
          {...props}
        />
        {trailing ? (
          <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>
        ) : null}
      </div>
      {message ? (
        <p
          id={messageId}
          aria-live="polite"
          className={cn("px-1 text-sm leading-snug break-words", toneClass[tone])}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
