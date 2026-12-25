"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";

import { ChatIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { getOrCreateDm } from "@/lib/chat/actions";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface ChatEntryButtonProps {
  /** The other person's profile id. */
  targetId: string;
  /** Display name for the accessible label ("Message Mira Tester"). */
  targetName: string;
  /** "pill" is the labelled profile button; "icon" is the compact row button. */
  variant?: "pill" | "icon";
  className?: string;
}

/**
 * Starts (or reopens) a direct chat with another profile. Calls get_or_create_dm
 * and pushes /chats/<id>; while the RPC runs it shows a spinner and blocks
 * double submits, and a failure keeps the user in place with a toast.
 */
export function ChatEntryButton({
  targetId,
  targetName,
  variant = "icon",
  className,
}: ChatEntryButtonProps) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);
  const pendingRef = useRef(false);

  const name = targetName || t("app.name");
  const ariaLabel = t("chats.messageUser", { name });
  const dismissError = useCallback(() => setError(null), []);

  async function handleClick() {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);

    try {
      const conversationId = await getOrCreateDm(createClient(), targetId);
      router.push(`/chats/${conversationId}`);
    } catch {
      pendingRef.current = false;
      setPending(false);
      setError({ id: Date.now(), message: t("chats.startError") });
    }
  }

  const spinner = (
    <span
      aria-hidden="true"
      className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
    />
  );

  return (
    <>
      {variant === "pill" ? (
        <button
          type="button"
          onClick={handleClick}
          disabled={pending}
          aria-label={ariaLabel}
          aria-busy={pending || undefined}
          className={cn(
            "press inline-flex h-12 w-full min-w-0 shrink-0 items-center justify-center gap-2 rounded-full border border-border bg-background px-6 text-base font-semibold text-foreground select-none hover:bg-surface disabled:cursor-default disabled:opacity-70",
            className,
          )}
        >
          {pending ? (
            <>
              {spinner}
              <span className="truncate">{t("chats.opening")}</span>
            </>
          ) : (
            <>
              <ChatIcon className="h-5 w-5 shrink-0" />
              <span className="truncate">{t("chats.message")}</span>
            </>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={handleClick}
          disabled={pending}
          aria-label={ariaLabel}
          aria-busy={pending || undefined}
          className={cn(
            "press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted select-none hover:bg-surface hover:text-foreground disabled:cursor-default disabled:opacity-60",
            className,
          )}
        >
          {pending ? spinner : <ChatIcon className="h-[22px] w-[22px]" />}
        </button>
      )}
      {error ? <Toast key={error.id} message={error.message} onDismiss={dismissError} /> : null}
    </>
  );
}
