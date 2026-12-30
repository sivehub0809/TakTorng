"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";

import { Avatar } from "@/components/app/avatar";
import { AvatarCropper } from "@/components/profile/avatar-cropper";
import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { ImageIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import {
  ALLOWED_IMAGE_ACCEPT,
  AVATAR_MAX_BYTES,
  AVATARS_BUCKET,
} from "@/lib/feed/constants";
import { imageExtensionForType, validateImageFile } from "@/lib/feed/storage";
import type { FeedProfile } from "@/lib/feed/types";
import { t, type MessageKey } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";
import { useHydrated } from "@/lib/use-hydrated";

const BIO_MAX = 160;
const NAME_MAX = 50;

interface EditProfileSheetProps {
  open: boolean;
  profile: FeedProfile;
  onClose: () => void;
  onSaved: (profile: FeedProfile) => void;
}

/**
 * "Edit profile" bottom sheet: display name, bio (160 chars) and a circular
 * avatar (JPG/PNG/WebP up to 2 MB). Uploads go to avatars/<my uid>/<uuid>.<ext>
 * and the old photo is removed after the profile row is saved.
 */
export function EditProfileSheet({ open, profile, onClose, onSaved }: EditProfileSheetProps) {
  const hydrated = useHydrated();
  const [name, setName] = useState(profile.display_name);
  const [bio, setBio] = useState(profile.bio ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [cropSource, setCropSource] = useState<{ url: string; name: string } | null>(null);
  const [removeAvatar, setRemoveAvatar] = useState(false);
  const [nameError, setNameError] = useState<MessageKey | null>(null);
  const [imageError, setImageError] = useState<MessageKey | null>(null);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const changePhotoRef = useRef<HTMLButtonElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const cropUrlRef = useRef<string | null>(null);

  function revokePreview() {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }

  function revokeCropSource() {
    if (cropUrlRef.current) {
      URL.revokeObjectURL(cropUrlRef.current);
      cropUrlRef.current = null;
    }
  }

  // Fresh form every time the sheet opens.
  useEffect(() => {
    if (!open) return;
    setName(profile.display_name);
    setBio(profile.bio ?? "");
    setFile(null);
    setRemoveAvatar(false);
    setNameError(null);
    setImageError(null);
    setFormError(null);
    setSaving(false);
    revokePreview();
    setPreviewUrl(null);
    revokeCropSource();
    setCropSource(null);
    // Only reset when opening; edits made while open must not be overwritten.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      if (cropUrlRef.current) {
        URL.revokeObjectURL(cropUrlRef.current);
        cropUrlRef.current = null;
      }
    };
  }, []);

  const cancelCrop = useCallback(() => {
    revokeCropSource();
    setCropSource(null);
    window.requestAnimationFrame(() => changePhotoRef.current?.focus({ preventScroll: true }));
  }, []);

  const applyCrop = useCallback(async (cropped: File): Promise<boolean> => {
    const invalid = validateImageFile(cropped, AVATAR_MAX_BYTES);
    if (invalid) {
      setImageError(
        invalid === "feed.imageTypeError" ? "profile.avatarTypeError" : "profile.avatarSizeError",
      );
      return false;
    }

    revokePreview();
    const url = URL.createObjectURL(cropped);
    previewUrlRef.current = url;
    setPreviewUrl(url);
    setFile(cropped);
    setRemoveAvatar(false);
    setImageError(null);
    revokeCropSource();
    setCropSource(null);
    window.requestAnimationFrame(() => changePhotoRef.current?.focus({ preventScroll: true }));
    return true;
  }, []);

  function requestClose() {
    if (saving) return;
    onClose();
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const next = input.files?.[0] ?? null;
    input.value = "";
    if (!next) return;

    const invalid = validateImageFile(next, AVATAR_MAX_BYTES);
    if (invalid) {
      setImageError(
        invalid === "feed.imageTypeError" ? "profile.avatarTypeError" : "profile.avatarSizeError",
      );
      return;
    }

    setImageError(null);
    revokeCropSource();
    const url = URL.createObjectURL(next);
    cropUrlRef.current = url;
    setCropSource({ url, name: next.name });
  }

  function removePhoto() {
    revokePreview();
    setPreviewUrl(null);
    setFile(null);
    setImageError(null);
    setRemoveAvatar(true);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;

    const trimmedName = name.trim();
    const trimmedBio = bio.trim();
    if (!trimmedName) {
      setNameError("errors.nameRequired");
      return;
    }
    if (trimmedName.length > NAME_MAX) {
      setNameError("errors.nameTooLong");
      return;
    }
    if (trimmedBio.length > BIO_MAX) {
      setFormError("profile.bioTooLong");
      return;
    }

    setNameError(null);
    setImageError(null);
    setFormError(null);
    setSaving(true);

    let uploadedPath: string | null = null;

    try {
      const supabase = createClient();

      if (file) {
        const path = `${profile.id}/${crypto.randomUUID()}.${imageExtensionForType(file.type)}`;
        const { error: uploadError } = await supabase.storage
          .from(AVATARS_BUCKET)
          .upload(path, file, {
            contentType: file.type,
            cacheControl: "31536000",
            upsert: false,
          });

        if (uploadError) {
          const message = uploadError.message ?? "";
          if (/mime|type/i.test(message)) setImageError("profile.avatarTypeError");
          else if (/size|too large|exceeded|maximum/i.test(message))
            setImageError("profile.avatarSizeError");
          else setFormError("profile.saveError");
          return;
        }
        uploadedPath = path;
      }

      const nextAvatar = uploadedPath ?? (removeAvatar ? null : profile.avatar_url);

      const { data, error } = await supabase
        .from("profiles")
        .update({
          display_name: trimmedName,
          bio: trimmedBio || null,
          avatar_url: nextAvatar,
        })
        .eq("id", profile.id)
        .select("id, username, display_name, avatar_url, bio")
        .single();

      if (error || !data) {
        if (uploadedPath) {
          try {
            await supabase.storage.from(AVATARS_BUCKET).remove([uploadedPath]);
          } catch {
            // Best effort; the file can only live in my own folder.
          }
        }
        setFormError("profile.saveError");
        return;
      }

      // Replacing or removing the photo: delete the old file after the row
      // points at the new one, best effort.
      if (profile.avatar_url && profile.avatar_url !== nextAvatar) {
        try {
          await supabase.storage.from(AVATARS_BUCKET).remove([profile.avatar_url]);
        } catch {
          // Leftover file can only sit in my own avatars folder.
        }
      }

      onSaved({
        id: data.id as string,
        username: (data.username as string | null) ?? profile.username,
        display_name: (data.display_name as string | null) ?? trimmedName,
        avatar_url: (data.avatar_url as string | null) ?? null,
        bio: (data.bio as string | null) ?? null,
      });
      onClose();
    } catch {
      if (uploadedPath) {
        try {
          await createClient().storage.from(AVATARS_BUCKET).remove([uploadedPath]);
        } catch {
          // Best effort cleanup of the fresh upload.
        }
      }
      setFormError("profile.saveError");
    } finally {
      setSaving(false);
    }
  }

  const displayedAvatar = previewUrl ?? (removeAvatar ? null : profile.avatar_url);
  const hasPhoto = Boolean(previewUrl) || (!removeAvatar && Boolean(profile.avatar_url));
  const bioRemainingTone = bio.length >= BIO_MAX ? "text-danger" : "text-muted";

  return (
    <BottomSheet
      open={open}
      onClose={requestClose}
      title={t("profile.editTitle")}
      busy={saving}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4 pb-1">
        <div className="flex flex-col items-center gap-2.5">
          <div aria-label={t("profile.avatarLabel")} role="img" className="flex justify-center">
            <Avatar
              username={profile.username}
              displayName={name || profile.display_name}
              avatarUrl={displayedAvatar}
              size={88}
            />
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept={ALLOWED_IMAGE_ACCEPT}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={handleFileChange}
          />

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              ref={changePhotoRef}
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={saving}
              className="press glass-pill inline-flex h-11 items-center gap-2 rounded-full px-4 text-sm font-medium text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ImageIcon className="h-5 w-5" />
              {t(hasPhoto ? "profile.avatarChange" : "profile.avatarAdd")}
            </button>
            {hasPhoto ? (
              <button
                type="button"
                onClick={removePhoto}
                disabled={saving}
                className="press inline-flex h-11 items-center rounded-full border border-border px-4 text-sm font-medium text-danger hover:bg-danger/10 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {t("profile.avatarRemove")}
              </button>
            ) : null}
          </div>
          <p className="text-center text-xs leading-snug text-muted">{t("profile.photoHint")}</p>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="edit-profile-name" className="px-1 text-sm font-medium text-foreground">
            {t("profile.nameLabel")}
          </label>
          <input
            id="edit-profile-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              if (nameError) setNameError(null);
            }}
            placeholder={t("profile.namePlaceholder")}
            maxLength={NAME_MAX}
            disabled={saving}
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? "edit-profile-name-message" : undefined}
            className={cn(
              "glass-field h-12 w-full rounded-2xl border px-4 text-base text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60",
              nameError ? "border-danger" : "border-field-border",
            )}
          />
          {nameError ? (
            <p
              id="edit-profile-name-message"
              role="alert"
              className="px-1 text-sm leading-snug text-danger"
            >
              {t(nameError)}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-1">
            <label htmlFor="edit-profile-bio" className="text-sm font-medium text-foreground">
              {t("profile.bioLabel")}
            </label>
            <span className={cn("text-xs tabular-nums", bioRemainingTone)}>
              {t("profile.bioCount", { count: bio.length, max: BIO_MAX })}
            </span>
          </div>
          <textarea
            id="edit-profile-bio"
            value={bio}
            onChange={(event) => {
              setBio(event.target.value);
              if (formError) setFormError(null);
            }}
            placeholder={t("profile.bioPlaceholder")}
            maxLength={BIO_MAX}
            rows={3}
            disabled={saving}
            className="glass-field w-full resize-none rounded-2xl border px-4 py-3 text-base leading-relaxed text-foreground placeholder:text-muted focus:border-primary focus:ring-2 focus:ring-ring/30 focus:outline-none disabled:opacity-60"
          />
        </div>

        {imageError ? <FormMessage tone="error">{t(imageError)}</FormMessage> : null}
        {formError ? <FormMessage tone="error">{t(formError)}</FormMessage> : null}

        <ActionButton
          type="submit"
          loading={saving}
          loadingText={t("profile.saving")}
          disabled={!hydrated}
        >
          {t("profile.save")}
        </ActionButton>
      </form>
      {cropSource ? (
        <AvatarCropper
          sourceUrl={cropSource.url}
          fileName={cropSource.name}
          onCancel={cancelCrop}
          onApply={applyCrop}
        />
      ) : null}
    </BottomSheet>
  );
}
