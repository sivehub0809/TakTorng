"use client";

import { usePresence } from "@/components/presence/presence-provider";
import { cn } from "@/lib/cn";

interface PresenceLabelProps {
  userId: string | null | undefined;
  className?: string;
  /** Hide when the user's presence has not been fetched yet. */
  hideWhenUnknown?: boolean;
}

/** Online dot + "Online" / "Active 5m ago" label, or null when unknown. */
export function PresenceLabel({
  userId,
  className,
  hideWhenUnknown = true,
}: PresenceLabelProps) {
  const presence = usePresence(userId);
  if (!presence.known || !presence.label) {
    if (hideWhenUnknown) return null;
    return <span className={cn("invisible", className)} aria-hidden="true">&nbsp;</span>;
  }

  return (
    <span
      data-presence={presence.online ? "online" : "offline"}
      data-presence-user={userId ?? undefined}
      className={cn(
        "inline-flex min-w-0 items-center gap-1.5 text-[11px] leading-none",
        presence.online ? "text-success" : "text-muted",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "h-1.5 w-1.5 shrink-0 rounded-full",
          presence.online ? "bg-success" : "bg-muted/60",
        )}
      />
      <span className="truncate">{presence.label}</span>
    </span>
  );
}
