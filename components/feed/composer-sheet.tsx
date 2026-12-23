"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { ImageIcon, VideoIcon, XIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import {
  ALLOWED_IMAGE_ACCEPT,
  ALLOWED_VIDEO_ACCEPT,
  POST_BODY_MAX,
  POST_IMAGE_MAX_BYTES,
  POST_IMAGES_BUCKET,
  POST_MEDIA_MAX,
  POST_VIDEO_MAX_BYTES,
  POST_VIDEOS_BUCKET,
} from "@/lib/feed/constants";
import { normalizeMedia } from "@/lib/feed/media";
import {
  deleteMediaFiles,
  imageExtensionForType,
  validateImageFile,
  validateVideoFile,
  videoExtensionForType,
} from "@/lib/feed/storage";
import type { FeedMedia, FeedPost, FeedUser } from "@/lib/feed/types";
import { t, type MessageKey } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

interface ComposerSheetProps {
  open: boolean;
  me: FeedUser;
  onClose: () => void;
  onCreated: (post: FeedPost) => void;
}

interface PendingPhoto {
  id: string;
  file: File;
  url: string;
}

interface PendingVideo {
  file: File;
  url: string;
}

interface CreatedPostRow {
  id: string;
  author_id: string;
  body: string | null;
  created_at: string;
  media: unknown;
}

/**
 * "New post" bottom sheet: textarea (2000 char counter), up to 5 photos or one
 * video with previews + remove buttons, inline errors, and the Post button
 * disabled while empty. Stays mounted so the exit animation plays.
 */
export function ComposerSheet({ open, me, onClose, onCreated }: ComposerSheetProps) {
  const hydrated = useHydrated();
  const [body, setBody] = useState("");
  const [photos, setPhotos] = useState<PendingPhoto[]>([]);
  const [video, setVideo] = useState<PendingVideo | null>(null);
  const [mediaError, setMediaError] = useState<MessageKey | null>(null);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const urlsRef = useRef<string[]>([]);

  function revokeUrl(url: string | null | undefined) {
    if (!url) return;
    URL.revokeObjectURL(url);
    urlsRef.current = urlsRef.current.filter((item) => item !== url);
  }

  function revokeAllUrls() {
    for (const url of urlsRef.current) URL.revokeObjectURL(url);
    urlsRef.current = [];
  }

  // Fresh form every time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setBody("");
    setPhotos([]);
    setVideo(null);
    setMediaError(null);
    setFormError(null);
    revokeAllUrls();
  }, [open]);

  // Release any object URLs when the feed unmounts.
  useEffect(() => {
    return () => {
      for (const url of urlsRef.current) URL.revokeObjectURL(url);
      urlsRef.current = [];
    };
  }, []);

  function requestClose() {
    if (submitting) return;
    onClose();
  }

  function handlePhotosChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const files = Array.from(input.files ?? []);
    input.value = "";
    if (files.length === 0) return;

    if (video) {
      setMediaError("feed.mediaMixError");
      return;
    }

    const remaining = POST_MEDIA_MAX - photos.length;
    const accepted: PendingPhoto[] = [];
    let validationError: MessageKey | null = null;
    let overflow = false;

    for (const file of files) {
      const invalid = validateImageFile(file, POST_IMAGE_MAX_BYTES);
      if (invalid) {
        validationError ??= invalid;
        continue;
      }
      if (accepted.length >= remaining) {
        overflow = true;
        continue;
      }
      const url = URL.createObjectURL(file);
      urlsRef.current.push(url);
      accepted.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        file,
        url,
      });
    }

    if (accepted.length > 0) {
      setPhotos((prev) => [...prev, ...accepted]);
    }
    setMediaError(overflow ? "feed.photoLimitError" : validationError);
  }

  function handleVideoChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = "";
    if (!next) return;

    if (photos.length > 0) {
      setMediaError("feed.mediaMixError");
      return;
    }

    const invalid = validateVideoFile(next, POST_VIDEO_MAX_BYTES);
    if (invalid) {
      setMediaError(invalid);
      return;
    }

    setMediaError(null);
    revokeUrl(video?.url);
    const url = URL.createObjectURL(next);
    urlsRef.current.push(url);
    setVideo({ file: next, url });
  }

  function removePhoto(id: string) {
    const target = photos.find((item) => item.id === id);
    revokeUrl(target?.url);
    setPhotos((prev) => prev.filter((item) => item.id !== id));
    setMediaError(null);
  }

  function removeVideo() {
    revokeUrl(video?.url);
    setVideo(null);
    setMediaError(null);
    if (videoInputRef.current) videoInputRef.current.value = "";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = body.trim();
    const hasMedia = photos.length > 0 || video !== null;
    if (!trimmed && !hasMedia) return;
    if (trimmed.length > POST_BODY_MAX) {
      setFormError("feed.bodyTooLong");
      return;
    }

    setMediaError(null);
    setFormError(null);
    setSubmitting(true);

    const uploaded: { kind: FeedMedia["kind"]; path: string }[] = [];
    let supabase: ReturnType<typeof createClient> | null = null;
    let created = false;

    try {
      supabase = createClient();

      for (const photo of photos) {
        const path = `${me.id}/${crypto.randomUUID()}.${imageExtensionForType(photo.file.type)}`;
        const { error: uploadError } = await supabase.storage
          .from(POST_IMAGES_BUCKET)
          .upload(path, photo.file, {
            contentType: photo.file.type,
            cacheControl: "31536000",
            upsert: false,
          });

        if (uploadError) {
          const message = uploadError.message ?? "";
          if (/mime|type/i.test(message)) setMediaError("feed.imageTypeError");
          else if (/size|too large|exceeded/i.test(message)) {
            setMediaError("feed.imageSizeError");
          } else setFormError("feed.postError");
          return;
        }
        uploaded.push({ kind: "image", path });
      }

      if (video) {
        const path = `${me.id}/${crypto.randomUUID()}.${videoExtensionForType(video.file.type)}`;
        const { error: uploadError } = await supabase.storage
          .from(POST_VIDEOS_BUCKET)
          .upload(path, video.file, {
            contentType: video.file.type,
            cacheControl: "31536000",
            upsert: false,
          });

        if (uploadError) {
          const message = uploadError.message ?? "";
          if (/mime|type/i.test(message)) setMediaError("feed.videoTypeError");
          else if (/size|too large|exceeded/i.test(message)) {
            setMediaError("feed.videoSizeError");
          } else setFormError("feed.postError");
          return;
        }
        uploaded.push({ kind: "video", path });
      }

      const { data, error } = await supabase.rpc("create_post", {
        p_body: trimmed,
        p_media: uploaded.map((item) => ({ kind: item.kind, path: item.path })),
      });

      if (error || !data) {
        setFormError("feed.postError");
        return;
      }

      const row = (Array.isArray(data) ? data[0] : data) as CreatedPostRow | null;
      if (!row?.id) {
        setFormError("feed.postError");
        return;
      }

      created = true;
      onCreated({
        id: row.id,
        author_id: row.author_id,
        body: row.body ?? "",
        media: normalizeMedia(row.media),
        created_at: row.created_at,
        username: me.username,
        display_name: me.display_name,
        avatar_url: me.avatar_url,
        like_count: 0,
        comment_count: 0,
        liked_by_me: false,
        repost_count: 0,
        reposted_by_me: false,
      });
    } catch {
      setFormError("feed.postError");
    } finally {
      // Do not leave orphaned uploads behind when the post was rejected.
      if (!created && supabase && uploaded.length > 0) {
        await deleteMediaFiles(supabase, uploaded);
      }
      setSubmitting(false);
    }
  }

  const isEmpty = body.trim().length === 0 && photos.length === 0 && video === null;
  const photosFull = photos.length >= POST_MEDIA_MAX;

  return (
    <BottomSheet
      open={open}
      onClose={requestClose}
      title={t("feed.newPost")}
      busy={submitting}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3">
        <label htmlFor="composer-body" className="sr-only">
          {t("feed.composerPlaceholder")}
        </label>
        <textarea
          id="composer-body"
          value={body}
          onChange={(event) => setBody(event.target.value)}
          placeholder={t("feed.composerPlaceholder")}
          maxLength={POST_BODY_MAX}
          rows={5}
          disabled={submitting}
          className="w-full resize-none rounded-2xl bg-surface px-4 py-3 text-base leading-relaxed text-foreground placeholder:text-muted disabled:opacity-60"
        />

        <input
          ref={photoInputRef}
          type="file"
          accept={ALLOWED_IMAGE_ACCEPT}
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handlePhotosChange}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept={ALLOWED_VIDEO_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleVideoChange}
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => photoInputRef.current?.click()}
            disabled={submitting || video !== null || photosFull}
            className="press inline-flex h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ImageIcon className="h-5 w-5" />
            {t("feed.addPhotos")}
          </button>
          <button
            type="button"
            onClick={() => videoInputRef.current?.click()}
            disabled={submitting || video !== null || photos.length > 0}
            className="press inline-flex h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            <VideoIcon className="h-5 w-5" />
            {t("feed.addVideo")}
          </button>
          <span
            className={cn(
              "ml-auto text-xs tabular-nums",
              body.length >= POST_BODY_MAX ? "text-danger" : "text-muted",
            )}
          >
            {t("feed.charCount", { count: body.length, max: POST_BODY_MAX })}
          </span>
        </div>

        {photos.length > 0 ? (
          <div>
            <p className="mb-1.5 text-[13px] text-muted">
              {t("feed.photoCount", { count: photos.length, max: POST_MEDIA_MAX })}
            </p>
            <div className="grid grid-cols-3 gap-2">
              {photos.map((photo, index) => (
                <div
                  key={photo.id}
                  className="relative aspect-square overflow-hidden rounded-xl bg-surface"
                >
                  <img
                    src={photo.url}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => removePhoto(photo.id)}
                    disabled={submitting}
                    aria-label={t("feed.removePhoto", { index: index + 1 })}
                    className="press absolute top-0 right-0 flex h-11 w-11 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-background/90 text-foreground">
                      <XIcon className="h-4 w-4" />
                    </span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {video ? (
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-viewer">
            <video
              src={video.url}
              controls
              muted
              playsInline
              preload="metadata"
              className="h-full w-full object-contain"
            />
            <button
              type="button"
              onClick={removeVideo}
              disabled={submitting}
              aria-label={t("feed.removeVideo")}
              className="press absolute top-1 right-1 flex h-11 w-11 items-center justify-center disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground">
                <XIcon className="h-4 w-4" />
              </span>
            </button>
          </div>
        ) : null}

        <p className="text-[13px] leading-snug text-muted">{t("feed.photoHint")}</p>

        {mediaError ? <FormMessage tone="error">{t(mediaError)}</FormMessage> : null}
        {formError ? <FormMessage tone="error">{t(formError)}</FormMessage> : null}

        <ActionButton
          type="submit"
          loading={submitting}
          loadingText={t("feed.posting")}
          disabled={!hydrated || isEmpty}
          className="mt-1"
        >
          {t("feed.post")}
        </ActionButton>
      </form>
    </BottomSheet>
  );
}
