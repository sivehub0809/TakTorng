"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { ImageIcon, XIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import {
  ALLOWED_IMAGE_ACCEPT,
  POST_BODY_MAX,
  POST_IMAGE_MAX_BYTES,
  POST_IMAGES_BUCKET,
} from "@/lib/feed/constants";
import { imageExtensionForType, validateImageFile } from "@/lib/feed/storage";
import type { FeedPost, FeedUser } from "@/lib/feed/types";
import { t, type MessageKey } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

interface ComposerSheetProps {
  open: boolean;
  me: FeedUser;
  onClose: () => void;
  onCreated: (post: FeedPost) => void;
}

/**
 * "New post" bottom sheet: textarea (2000 char counter), one optional image
 * (JPG/PNG/WebP, max 5 MB) with preview + remove, inline errors, and the Post
 * button disabled while empty. Stays mounted so the exit animation plays.
 */
export function ComposerSheet({ open, me, onClose, onCreated }: ComposerSheetProps) {
  const hydrated = useHydrated();
  const [body, setBody] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState<MessageKey | null>(null);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);

  function revokePreview() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }

  // Fresh form every time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setBody("");
    setFile(null);
    setImageError(null);
    setFormError(null);
    revokePreview();
    setPreviewUrl(null);
  }, [open]);

  // Release the object URL when the feed unmounts.
  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  function requestClose() {
    if (submitting) return;
    onClose();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = "";
    if (!next) return;

    const invalid = validateImageFile(next, POST_IMAGE_MAX_BYTES);
    if (invalid) {
      setImageError(invalid);
      return;
    }

    setImageError(null);
    revokePreview();
    const url = URL.createObjectURL(next);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setFile(next);
  }

  function removePhoto() {
    revokePreview();
    setPreviewUrl(null);
    setFile(null);
    setImageError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = body.trim();
    if (!trimmed && !file) return;
    if (trimmed.length > POST_BODY_MAX) {
      setFormError("feed.bodyTooLong");
      return;
    }

    setImageError(null);
    setFormError(null);
    setSubmitting(true);

    let uploadedPath: string | null = null;

    try {
      const supabase = createClient();

      if (file) {
        const path = `${me.id}/${crypto.randomUUID()}.${imageExtensionForType(file.type)}`;
        const { error: uploadError } = await supabase.storage
          .from(POST_IMAGES_BUCKET)
          .upload(path, file, {
            contentType: file.type,
            cacheControl: "31536000",
            upsert: false,
          });

        if (uploadError) {
          const message = uploadError.message ?? "";
          if (/mime|type/i.test(message)) setImageError("feed.imageTypeError");
          else if (/size|too large|exceeded/i.test(message)) setImageError("feed.imageSizeError");
          else setFormError("feed.postError");
          return;
        }
        uploadedPath = path;
      }

      const { data, error } = await supabase
        .from("posts")
        .insert({ author_id: me.id, body: trimmed, image_path: uploadedPath })
        .select("id, author_id, body, image_path, created_at")
        .single();

      if (error || !data) {
        // Do not leave an orphaned upload behind when the row was rejected.
        if (uploadedPath) {
          try {
            await supabase.storage.from(POST_IMAGES_BUCKET).remove([uploadedPath]);
          } catch {
            // Best effort; the file can only live in my own folder.
          }
        }
        setFormError("feed.postError");
        return;
      }

      onCreated({
        id: data.id as string,
        author_id: data.author_id as string,
        body: (data.body as string | null) ?? "",
        image_path: (data.image_path as string | null) ?? null,
        created_at: data.created_at as string,
        username: me.username,
        display_name: me.display_name,
        avatar_url: me.avatar_url,
        like_count: 0,
        comment_count: 0,
        liked_by_me: false,
      });
    } catch {
      setFormError("feed.postError");
    } finally {
      setSubmitting(false);
    }
  }

  const isEmpty = body.trim().length === 0 && !file;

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
          ref={fileInputRef}
          type="file"
          accept={ALLOWED_IMAGE_ACCEPT}
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFileChange}
        />

        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={submitting}
            className="press inline-flex h-11 items-center gap-2 rounded-full border border-border px-4 text-sm font-medium text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ImageIcon className="h-5 w-5" />
            {t(file ? "feed.changePhoto" : "feed.addPhoto")}
          </button>
          <span
            className={cn(
              "text-xs tabular-nums",
              body.length >= POST_BODY_MAX ? "text-danger" : "text-muted",
            )}
          >
            {t("feed.charCount", { count: body.length, max: POST_BODY_MAX })}
          </span>
        </div>

        {previewUrl ? (
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-surface">
            <img src={previewUrl} alt="" className="h-full w-full object-cover" />
            <button
              type="button"
              onClick={removePhoto}
              disabled={submitting}
              aria-label={t("feed.removePhoto")}
              className="press absolute top-2 right-2 flex h-11 w-11 items-center justify-center rounded-full bg-background/90 text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <XIcon className="h-5 w-5" />
            </button>
          </div>
        ) : (
          <p className="text-[13px] leading-snug text-muted">{t("feed.photoHint")}</p>
        )}

        {imageError ? <FormMessage tone="error">{t(imageError)}</FormMessage> : null}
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
