"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { Avatar } from "@/components/app/avatar";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { REPOST_BODY_MAX } from "@/lib/feed/constants";
import type { FeedPost } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface RepostSheetProps {
  /** The post being reposted, or null when the sheet is closed. */
  post: FeedPost | null;
  onClose: () => void;
  /** Resolves true when the repost was saved; false keeps the sheet open with an error. */
  onSubmit: (postId: string, body: string) => Promise<boolean>;
}

/**
 * Repost bottom sheet: optional quote/description (up to 500 characters) and a
 * preview of the original post. Stays mounted through the exit animation so
 * the last post keeps rendering while the sheet slides away.
 */
export function RepostSheet({ post, onClose, onSubmit }: RepostSheetProps) {
  const [shown, setShown] = useState<FeedPost | null>(post);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!post) return;
    setShown(post);
    setBody("");
    setError(null);
    setSubmitting(false);
  }, [post]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!shown || submitting) return;

    const quote = body.trim();
    if (quote.length > REPOST_BODY_MAX) {
      setError(t("repost.tooLong"));
      return;
    }

    setError(null);
    setSubmitting(true);
    const ok = await onSubmit(shown.id, quote);
    if (!mountedRef.current) return;
    setSubmitting(false);
    if (ok) {
      onClose();
    } else {
      setError(t("repost.error"));
    }
  }

  const name = shown ? shown.display_name || shown.username : "";
  const handle = shown?.username ?? "";

  return (
    <BottomSheet
      open={Boolean(post)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={t("repost.title")}
      busy={submitting}
    >
      {shown ? (
        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3 pb-1">
          <div
            aria-label={t("repost.originalLabel")}
            className="flex items-start gap-2.5 rounded-2xl border border-border/70 bg-surface/50 p-3"
          >
            <Avatar
              username={shown.username}
              displayName={name}
              avatarUrl={shown.avatar_url}
              size={32}
            />
            <div className="min-w-0 flex-1">
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                <span className="truncate text-[13px] leading-tight font-semibold text-foreground">
                  {name}
                </span>
                {handle ? (
                  <span className="truncate text-[12px] leading-tight text-muted">
                    {t("post.handle", { username: handle })}
                  </span>
                ) : null}
              </div>
              {shown.body ? (
                <p className="mt-1 line-clamp-3 text-[13px] leading-snug break-words whitespace-pre-wrap text-muted">
                  {shown.body}
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <label
                htmlFor="repost-body"
                className="text-sm font-medium text-foreground"
              >
                {t("repost.descriptionLabel")}
              </label>
              <span
                className={
                  body.length >= REPOST_BODY_MAX
                    ? "text-xs tabular-nums text-danger"
                    : "text-xs tabular-nums text-muted"
                }
              >
                {t("repost.charCount", { count: body.length, max: REPOST_BODY_MAX })}
              </span>
            </div>
            <textarea
              id="repost-body"
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
                if (error) setError(null);
              }}
              placeholder={t("repost.placeholder")}
              maxLength={REPOST_BODY_MAX}
              rows={3}
              disabled={submitting}
              aria-invalid={error ? true : undefined}
              className="glass-field w-full resize-none rounded-2xl border border-field-border px-4 py-3 text-base leading-relaxed text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
            />
          </div>

          {error ? <FormMessage tone="error">{error}</FormMessage> : null}

          <ActionButton
            type="submit"
            loading={submitting}
            loadingText={t("repost.submitting")}
          >
            {t("repost.submit")}
          </ActionButton>
        </form>
      ) : null}
    </BottomSheet>
  );
}
