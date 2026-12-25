"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { ImageIcon, MicIcon, VideoIcon, XIcon } from "@/components/ui/icons";
import { getSignedMediaUrl } from "@/lib/chat/media";
import type { LocalMessage } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface SignedMediaState {
  url: string | null;
  loading: boolean;
  failed: boolean;
}

/**
 * Resolve a private chat-media object to a signed URL. Session-local object
 * URLs from an optimistic send are used straight away; otherwise the shared
 * cached signed-URL helper resolves the persisted path. Retry re-requests.
 */
function useSignedMediaUrl(path: string | null, localUrl?: string | null) {
  const [state, setState] = useState<SignedMediaState>(() =>
    localUrl
      ? { url: localUrl, loading: false, failed: false }
      : { url: null, loading: Boolean(path), failed: false },
  );
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (localUrl) {
      setState({ url: localUrl, loading: false, failed: false });
      return;
    }
    if (!path) {
      setState({ url: null, loading: false, failed: false });
      return;
    }

    let cancelled = false;
    setState({ url: null, loading: true, failed: false });
    void (async () => {
      try {
        const url = await getSignedMediaUrl(createClient(), path);
        if (!cancelled) setState({ url, loading: false, failed: false });
      } catch {
        if (!cancelled) setState({ url: null, loading: false, failed: true });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [attempt, localUrl, path]);

  return {
    ...state,
    retry: () => setAttempt((value) => value + 1),
  };
}

interface MediaPlaceholderProps {
  kind: LocalMessage["kind"];
  mine: boolean;
  label?: string;
}

function MediaSkeleton({ kind, mine, label }: MediaPlaceholderProps) {
  const Icon = kind === "image" ? ImageIcon : kind === "video" ? VideoIcon : MicIcon;
  return (
    <div
      aria-busy="true"
      className={cn(
        "flex h-44 w-56 max-w-full flex-col items-center justify-center gap-2 rounded-xl",
        mine ? "bg-primary-foreground/15" : "bg-background/60",
      )}
    >
      <Icon className={cn("h-5 w-5", mine ? "text-primary-foreground/80" : "text-muted")} />
      <span role="status" className={cn("text-xs", mine ? "text-primary-foreground/80" : "text-muted")}>
        {label ?? t("chat.mediaLoading")}
      </span>
    </div>
  );
}

interface MediaErrorProps {
  onRetry: () => void;
}

function MediaError({ onRetry }: MediaErrorProps) {
  return (
    <div className="flex h-32 w-56 max-w-full flex-col items-center justify-center gap-1 rounded-xl bg-background/70 px-3 text-center">
      <span className="text-xs text-foreground">{t("chat.mediaLoadError")}</span>
      <button
        type="button"
        onClick={onRetry}
        className="press inline-flex h-11 items-center justify-center rounded-full px-4 text-xs font-semibold text-primary hover:bg-surface"
      >
        {t("feed.retry")}
      </button>
    </div>
  );
}

interface ChatMediaContentProps {
  message: LocalMessage;
  /** The other member's display name (used in media alt/labels). */
  otherName: string;
  mine: boolean;
  onOpenImage: (url: string) => void;
}

/**
 * Image / video / voice-note content inside a chat bubble. Media is resolved
 * lazily to a signed URL with loading, error + Retry states. Photos open the
 * full-screen viewer; videos use inline controls; voice notes use the native
 * audio controls (always keyboard accessible).
 */
export function ChatMediaContent({
  message,
  otherName,
  mine,
  onOpenImage,
}: ChatMediaContentProps) {
  const signed = useSignedMediaUrl(message.media_path, message.local_media_url);

  if (signed.loading) {
    return (
      <MediaSkeleton
        kind={message.kind}
        mine={mine}
        label={message.kind === "audio" ? t("chat.previewAudio") : undefined}
      />
    );
  }

  if (signed.failed || !signed.url) {
    return <MediaError onRetry={signed.retry} />;
  }

  if (message.kind === "image") {
    return (
      <button
        type="button"
        onClick={() => onOpenImage(signed.url as string)}
        aria-label={t("chat.openPhoto")}
        data-chat-image="true"
        className="press block max-w-full cursor-zoom-in overflow-hidden rounded-xl bg-viewer"
      >
        <img
          src={signed.url}
          alt={t("chat.photoAlt", { name: otherName })}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="max-h-80 w-auto max-w-full object-cover"
        />
      </button>
    );
  }

  if (message.kind === "video") {
    return (
      <div
        data-chat-video="true"
        className="w-64 max-w-full overflow-hidden rounded-xl bg-viewer"
      >
        <video
          src={signed.url}
          controls
          playsInline
          preload="metadata"
          aria-label={t("chat.videoLabel", { name: otherName })}
          className="max-h-80 w-full bg-viewer object-contain"
        />
      </div>
    );
  }

  return (
    <div
      data-chat-audio="true"
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-xl px-1 py-0.5",
        mine ? "bg-primary-foreground/10" : "bg-background/50",
      )}
    >
      <audio
        src={signed.url}
        controls
        preload="metadata"
        aria-label={t("chat.voiceLabel", { name: otherName })}
        className="h-11 w-60 max-w-full"
      />
    </div>
  );
}

interface ChatImageViewerProps {
  url: string;
  name: string;
  onClose: () => void;
}

/** Full-screen viewer for one chat photo (Escape / close button dismiss). */
export function ChatImageViewer({ url, name, onClose }: ChatImageViewerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
      }
    }
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown, true);
      previouslyFocused?.focus?.({ preventScroll: true });
    };
  }, []);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("chat.photoViewerLabel")}
      data-chat-image-viewer="true"
      className="viewer-in fixed inset-0 z-50 flex flex-col bg-viewer text-viewer-foreground"
    >
      <header className="relative flex h-14 shrink-0 items-center justify-center px-14">
        <span className="truncate text-sm font-medium text-viewer-foreground/80">{name}</span>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          aria-label={t("chat.closePhoto")}
          className="press absolute top-1.5 right-2 flex h-11 w-11 items-center justify-center rounded-full text-viewer-foreground hover:bg-viewer-foreground/10"
        >
          <XIcon className="h-6 w-6" />
        </button>
      </header>
      <div className="flex flex-1 items-center justify-center px-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
        <img
          src={url}
          alt={t("chat.photoAlt", { name })}
          draggable={false}
          className="max-h-full max-w-full object-contain select-none"
        />
      </div>
    </div>,
    document.body,
  );
}
