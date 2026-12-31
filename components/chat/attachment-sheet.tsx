"use client";

import { BottomSheet } from "@/components/ui/bottom-sheet";
import {
  ChevronRightIcon,
  ImageIcon,
  LocationIcon,
  VideoIcon,
} from "@/components/ui/icons";
import { t } from "@/lib/i18n";

interface AttachmentSheetProps {
  open: boolean;
  onClose: () => void;
  /** Called when the user picks a media kind (parent opens the file picker). */
  onPick: (kind: "image" | "video") => void;
  /** Called when the user wants to share their current location. */
  onPickLocation: () => void;
  /** Optional E2EE scope note (media attachments are plaintext in Phase 1). */
  notice?: string | null;
}

const ROW_CLASS =
  "press flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface";

/**
 * "Add to message" bottom sheet: choose a photo, a video or a location. The
 * parent opens the matching hidden file input from the same click gesture so
 * mobile browsers allow the picker.
 */
export function AttachmentSheet({
  open,
  onClose,
  onPick,
  onPickLocation,
  notice,
}: AttachmentSheetProps) {
  return (
    <BottomSheet open={open} onClose={onClose} title={t("chat.attachTitle")}>
      <div className="flex flex-col gap-1 pb-1">
        <button
          type="button"
          onClick={() => onPick("image")}
          data-attach-kind="image"
          className={ROW_CLASS}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <ImageIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-semibold text-foreground">
            {t("chat.attachPhoto")}
          </span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
        </button>

        <button
          type="button"
          onClick={() => onPick("video")}
          data-attach-kind="video"
          className={ROW_CLASS}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <VideoIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-semibold text-foreground">
            {t("chat.attachVideo")}
          </span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
        </button>

        <button
          type="button"
          onClick={onPickLocation}
          data-attach-kind="location"
          className={ROW_CLASS}
        >
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <LocationIcon className="h-5 w-5" />
          </span>
          <span className="min-w-0 flex-1 text-[15px] font-semibold text-foreground">
            {t("chat.attachLocation")}
          </span>
          <ChevronRightIcon className="h-5 w-5 shrink-0 text-muted" />
        </button>
        {notice ? (
          <p
            data-e2ee-media-notice="true"
            className="mt-1 px-2 text-xs leading-relaxed text-muted"
          >
            {notice}
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}
