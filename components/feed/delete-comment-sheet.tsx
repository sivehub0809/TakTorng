"use client";

import { useEffect, useState } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import type { FeedComment } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface DeleteCommentSheetProps {
  /** The comment whose delete sheet is open, or null when closed. */
  comment: FeedComment | null;
  /** Number of replies that will be removed with this comment. */
  replyCount?: number;
  onClose: () => void;
  /** Resolves true when deleted; false restores it in the comments list. */
  onDelete: (comment: FeedComment) => Promise<boolean>;
}

/**
 * Bottom sheet confirming deletion of one of my comments. Shows a short quote
 * of the comment, a loading state on the delete button and an inline error if
 * the delete fails. Stays mounted so the exit animation can play.
 */
export function DeleteCommentSheet({
  comment,
  replyCount = 0,
  onClose,
  onDelete,
}: DeleteCommentSheetProps) {
  const [shown, setShown] = useState<FeedComment | null>(comment);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  // Keep the last comment while the sheet slides away after `comment` is null.
  useEffect(() => {
    if (comment) setShown(comment);
  }, [comment]);

  useEffect(() => {
    if (comment) {
      setFailed(false);
      setDeleting(false);
    }
  }, [comment]);

  async function handleConfirm() {
    if (!shown || deleting) return;
    setDeleting(true);
    setFailed(false);
    const ok = await onDelete(shown);
    setDeleting(false);
    if (ok) onClose();
    else setFailed(true);
  }

  return (
    <BottomSheet
      open={Boolean(comment)}
      onClose={onClose}
      title={t("comments.deleteTitle")}
      busy={deleting}
    >
      <div className="flex flex-col gap-4">
        {shown ? (
          <p className="max-h-28 overflow-y-auto rounded-2xl bg-surface px-4 py-3 text-[15px] leading-snug break-words whitespace-pre-wrap text-foreground">
            {shown.body}
          </p>
        ) : null}
        <p className="text-center text-[15px] leading-relaxed text-muted">
          {t(replyCount > 0 ? "comments.deleteWithRepliesBody" : "comments.deleteBody")}
        </p>

        {failed ? <FormMessage tone="error">{t("comments.deleteError")}</FormMessage> : null}

        <div className="flex gap-3">
          <div className="flex-1">
            <ActionButton variant="secondary" onClick={onClose} disabled={deleting}>
              {t("common.cancel")}
            </ActionButton>
          </div>
          <div className="flex-1">
            <ActionButton
              variant="danger"
              loading={deleting}
              loadingText={t("comments.deleting")}
              onClick={handleConfirm}
            >
              {t("comments.delete")}
            </ActionButton>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
}
