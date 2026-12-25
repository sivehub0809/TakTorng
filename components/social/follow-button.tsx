"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { CheckIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { setFollowing as persistFollowing } from "@/lib/social/actions";
import { createClient } from "@/lib/supabase/client";

interface FollowButtonProps {
  meId: string;
  targetId: string;
  /** Used in the accessible label ("Follow Mira Tester"). */
  displayName: string;
  initialFollowing: boolean;
  /** Called optimistically on toggle and again if the request rolls back. */
  onChange?: (following: boolean) => void;
  size?: "sm" | "lg";
  className?: string;
}

/**
 * Optimistic follow/unfollow pill. 44px+ tall in both sizes, pressed scale
 * 0.97, spinner while the request runs, and a toast + rollback if it fails.
 */
export function FollowButton({
  meId,
  targetId,
  displayName,
  initialFollowing,
  onChange,
  size = "sm",
  className,
}: FollowButtonProps) {
  const [following, setFollowing] = useState(initialFollowing);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ id: number; message: string } | null>(null);

  const pendingRef = useRef(false);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Keep in sync if the server sends fresh state after a refresh/navigation.
  useEffect(() => {
    if (!pendingRef.current) setFollowing(initialFollowing);
  }, [initialFollowing]);

  const dismissError = useCallback(() => setError(null), []);

  async function handleClick() {
    if (pendingRef.current) return;
    const previous = following;
    const next = !previous;

    pendingRef.current = true;
    setPending(true);
    setFollowing(next);
    onChangeRef.current?.(next);

    try {
      const supabase = createClient();
      await persistFollowing(supabase, meId, targetId, next);
    } catch {
      setFollowing(previous);
      onChangeRef.current?.(previous);
      setError({ id: Date.now(), message: t("social.followError") });
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  }

  const name = displayName || t("app.name");
  const label = following ? t("social.following") : t("social.follow");
  const ariaLabel = following
    ? t("social.unfollowUser", { name })
    : t("social.followUser", { name });

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        disabled={pending}
        aria-pressed={following}
        aria-busy={pending || undefined}
        aria-label={ariaLabel}
        className={cn(
          "press inline-flex min-w-0 shrink-0 items-center justify-center gap-1.5 rounded-full font-semibold select-none disabled:cursor-default disabled:opacity-70",
          size === "lg" ? "h-12 w-full px-6 text-base" : "h-11 px-4 text-sm",
          following
            ? "border border-border bg-background text-foreground hover:bg-surface"
            : "bg-primary text-primary-foreground hover:bg-primary-hover",
          className,
        )}
      >
        {pending ? (
          <span
            aria-hidden="true"
            className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:hidden"
          />
        ) : following ? (
          <CheckIcon className="h-4 w-4 shrink-0" />
        ) : null}
        <span className="truncate">{label}</span>
      </button>
      {error ? (
        <Toast key={error.id} message={error.message} onDismiss={dismissError} />
      ) : null}
    </>
  );
}
