"use client";

import { useEffect, useState } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import { TrashIcon } from "@/components/ui/icons";
import type { FeedPost } from "@/lib/feed/types";
import { t } from "@/lib/i18n";

interface DeletePostSheetProps {
  /** The post whose options sheet is open, or null when closed. */
  post: FeedPost | null;
  onClose: () => void;
  /** Resolves true when the post was deleted; false restores it in the feed. */
  onDelete: (post: FeedPost) => Promise<boolean>;
}

type Step = "options" | "confirm";

/**
 * "..." sheet for my own posts. Step 1 offers Delete post / Cancel; step 2 is
 * the confirmation with a loading state and inline error if the delete fails.
 * Stays mounted so `shown` can keep rendering while the sheet slides away.
 */
export function DeletePostSheet({ post, onClose, onDelete }: DeletePostSheetProps) {
  const [shown, setShown] = useState<FeedPost | null>(post);
  const [step, setStep] = useState<Step>("options");
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);

  // Keep the last post while the sheet exits after `post` becomes null.
  useEffect(() => {
    if (post) setShown(post);
  }, [post]);

  // Reset to step 1 whenever a post sheet is opened.
  useEffect(() => {
    if (post) {
      setStep("options");
      setFailed(false);
      setDeleting(false);
    }
  }, [post]);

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
      open={Boolean(post)}
      onClose={onClose}
      title={t(step === "confirm" ? "post.deleteConfirmTitle" : "post.moreOptions")}
      busy={deleting}
    >
      {step === "options" ? (
        <div className="flex flex-col gap-2 pb-1">
          <button
            type="button"
            onClick={() => setStep("confirm")}
            className="press flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-danger/10 text-[15px] font-semibold text-danger hover:bg-danger/15"
          >
            <TrashIcon className="h-5 w-5" />
            {t("post.delete")}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="press flex h-12 w-full items-center justify-center rounded-2xl text-[15px] font-medium text-muted hover:bg-surface"
          >
            {t("common.cancel")}
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="text-center text-[15px] leading-relaxed text-muted">
            {t("post.deleteConfirmBody")}
          </p>

          {failed ? <FormMessage tone="error">{t("post.deleteError")}</FormMessage> : null}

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
                loadingText={t("post.deleting")}
                onClick={handleConfirm}
              >
                {t("post.delete")}
              </ActionButton>
            </div>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
