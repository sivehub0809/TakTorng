"use client";

import { useEffect, useRef, useState } from "react";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { CheckIcon, LinkIcon, ShareIcon } from "@/components/ui/icons";
import type { FeedPost } from "@/lib/feed/types";
import { t } from "@/lib/i18n";
import { copyTextToClipboard } from "@/lib/share";

interface ShareSheetProps {
  /** The post being shared, or null when the sheet is closed. */
  post: FeedPost | null;
  onClose: () => void;
  /** Small transient confirmation/error message. */
  onToast: (message: string) => void;
}

/**
 * Share bottom sheet: shows a short preview of the post and its permanent
 * /p/<id> link, with Copy link (async Clipboard API + legacy fallback) and a
 * native Share button when the browser supports navigator.share. Stays
 * mounted through the exit animation so the last post keeps rendering.
 */
export function ShareSheet({ post, onClose, onToast }: ShareSheetProps) {
  const [shown, setShown] = useState<FeedPost | null>(post);
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCanNativeShare(
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    );
  }, []);

  useEffect(() => {
    if (!post) return;
    setShown(post);
    setUrl(`${window.location.origin}/p/${post.id}`);
    setCopied(false);
    setCopying(false);
    setSharing(false);
    setFailed(false);
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  }, [post]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
    };
  }, []);

  async function handleCopy() {
    if (!url || copying) return;
    setCopying(true);
    setFailed(false);
    try {
      await copyTextToClipboard(url);
      setCopied(true);
      onToast(t("post.shareCopied"));
      if (resetTimerRef.current) window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setFailed(true);
      onToast(t("post.shareError"));
    } finally {
      setCopying(false);
    }
  }

  async function handleNativeShare() {
    if (!shown || !url || sharing) return;
    if (typeof navigator === "undefined" || typeof navigator.share !== "function") return;

    setSharing(true);
    setFailed(false);
    try {
      const body = shown.body.trim();
      await navigator.share({
        title: t("app.name"),
        ...(body ? { text: body.slice(0, 280) } : {}),
        url,
      });
      onToast(t("post.shareDone"));
    } catch (error) {
      // Dismissing the native share sheet is not an error.
      if ((error as { name?: string } | null)?.name !== "AbortError") {
        setFailed(true);
        onToast(t("post.shareError"));
      }
    } finally {
      setSharing(false);
    }
  }

  const previewName = shown ? shown.display_name || shown.username : "";

  return (
    <BottomSheet
      open={Boolean(post)}
      onClose={onClose}
      title={t("post.shareTitle")}
      busy={sharing}
    >
      <div className="flex flex-col gap-3 pb-1">
        {shown ? (
          <div className="rounded-2xl bg-surface px-4 py-3">
            <p className="truncate text-[13px] font-semibold text-foreground">{previewName}</p>
            {shown.body.trim() ? (
              <p className="mt-1 line-clamp-3 text-sm leading-snug break-words whitespace-pre-wrap text-muted">
                {shown.body.trim()}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex items-center gap-2 rounded-2xl border border-border px-3 py-2.5">
          <LinkIcon className="h-4 w-4 shrink-0 text-muted" />
          <span className="sr-only">{t("post.shareLinkLabel")}</span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted select-all">{url}</span>
        </div>

        {failed ? <FormMessage tone="error">{t("post.shareError")}</FormMessage> : null}

        <button
          type="button"
          onClick={() => void handleCopy()}
          disabled={copying || !url}
          aria-busy={copying || undefined}
          className="press flex h-12 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-base font-semibold text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60"
        >
          {copying ? (
            <span
              aria-hidden="true"
              className="h-5 w-5 animate-spin rounded-full border-2 border-primary-foreground border-t-transparent motion-reduce:hidden"
            />
          ) : copied ? (
            <CheckIcon className="h-5 w-5" />
          ) : (
            <LinkIcon className="h-5 w-5" />
          )}
          {copying
            ? t("post.copyingLink")
            : copied
              ? t("post.linkCopied")
              : t("post.copyLink")}
        </button>

        {canNativeShare ? (
          <button
            type="button"
            onClick={() => void handleNativeShare()}
            disabled={sharing || !url}
            aria-busy={sharing || undefined}
            className="press flex h-12 w-full items-center justify-center gap-2 rounded-full border border-border px-6 text-base font-semibold text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
          >
            {sharing ? (
              <span
                aria-hidden="true"
                className="h-5 w-5 animate-spin rounded-full border-2 border-foreground border-t-transparent motion-reduce:hidden"
              />
            ) : (
              <ShareIcon className="h-5 w-5" />
            )}
            {sharing ? t("post.sharingNative") : t("post.shareNative")}
          </button>
        ) : null}
      </div>
    </BottomSheet>
  );
}
