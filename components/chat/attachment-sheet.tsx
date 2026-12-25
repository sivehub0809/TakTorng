"use client";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import { ChevronRightIcon, ImageIcon, VideoIcon } from "@/components/ui/icons";
import { t } from "@/lib/i18n";

interface AttachmentSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called when the user picks a media kind (parent opens the file picker). */
  onPick: (kind: "image" | "video") => void;
}

/**
 * "Add to message" bottom sheet: choose a photo or a video. The parent opens
 * the matching hidden file input from the same click gesture so mobile
 * browsers allow the picker.
 */
export function AttachmentSheet({ open, onClose, onPick }: AttachmentSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title={t("chat.attachTitle")}>
      <div className="flex flex-col gap-1 pb-1">
        <button
          type="button"
          onClick={() => onPick("image")}
          data-attach-kind="image"
          className="press flex min-h-16 w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-surface"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ImageIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-foreground">
              {t("chat.attachPhoto")}
            </span>
            <span className="mt-0.5 block text-[13px] leading-snug text-muted">
              {t("chat.attachPhotoHint")}
            </span>
          </span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
        </button>

        <button
          type="button"
          onClick={() => onPick("video")}
          data-attach-kind="video"
          className="press flex min-h-16 w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left hover:bg-surface"
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <VideoIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-foreground">
              {t("chat.attachVideo")}
            </span>
            <span className="mt-0.5 block text-[13px] leading-snug text-muted">
              {t("chat.attachVideoHint")}
            </span>
          </span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
        </button>
      </div>
    </BottomSheet>
  );
}
