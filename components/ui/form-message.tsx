import type { ReactNode } from "react";

import { cn } from "@/lib/cn";

interface FormMessageProps {
  tone: "error" | "success";
  children: ReactNode;
  className?: string;
}

/**
 * Inline form-level feedback (under the fields, never a browser alert).
 * Errors are announced assertively, successes politely.
 */
export function FormMessage({ tone, children, className }: FormMessageProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "rounded-2xl border px-4 py-3 text-sm leading-snug break-words",
        tone === "error"
          ? "border-danger/30 bg-danger/10 text-danger"
          : "border-success/30 bg-success/10 text-success",
        className,
      )}
    >
      {children}
    </div>
  );
}
