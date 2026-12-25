"use client";

import { useEffect, useRef, useState } from "react";

import { ActionButton } from "@/components/ui/action-button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { FormMessage } from "@/components/ui/form-message";
import {
  PencilIcon,
  ReplyIcon,
  TrashIcon,
} from "@/components/ui/icons";
import { CHAT_QUICK_REACTIONS } from "@/lib/chat/constants";
import type { LocalMessage } from "@/lib/chat/types";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";

interface MessageActionSheetProps {
  /** The message whose options are open, or null when closed. */
  target: LocalMessage | null;
  meId: string;
  onClose: () => void;
  onReply: (message: LocalMessage) => void;
  onEdit: (message: LocalMessage) => void;
  onDelete: (message: LocalMessage) => void;
  /** Resolves true when the reaction was saved (sheet then closes). */
  onToggleReaction: (message: LocalMessage, emoji: string) => Promise<boolean>;
}

/**
 * Message options sheet: quick emoji reactions (toggle the caller's reaction;
 * picking a different one replaces it), Reply, and — on the caller's own
 * non-deleted messages — Edit and Delete. Buttons are 44px+, reaction state
 * shows a spinner while saving, and failures display inline with retry-by-tap.
 * Stays mounted through the exit animation so the last message keeps showing.
 */
export function MessageActionSheet({
  target,
  meId,
  onClose,
  onReply,
  onEdit,
  onDelete,
  onToggleReaction,
}: MessageActionSheetProps) {
  const [shown, setShown] = useState<LocalMessage | null>(target);
  const [pendingEmoji, setPendingEmoji] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const targetId = target?.id ?? null;
  const targetKey = target?.key ?? null;
  const lastTargetKeyRef = useRef<string | null>(null);

  // Reset local sheet state only when a different message is opened (or after
  // closing); live reaction updates for the same message must not clear an
  // in-flight reaction spinner or inline error.
  useEffect(() => {
    if (!target) {
      lastTargetKeyRef.current = null;
      return;
    }
    if (lastTargetKeyRef.current === target.key) return;
    lastTargetKeyRef.current = target.key;
    setShown(target);
    setPendingEmoji(null);
    setError(null);
  }, [target, targetId, targetKey]);

  // Keep the displayed reactions fresh if a Realtime reaction arrives while open.
  useEffect(() => {
    if (!target || !shown || shown.key !== target.key) return;
    if (target.reactions !== shown.reactions || target.deleted_at !== shown.deleted_at) {
      setShown(target);
    }
  }, [shown, target]);

  const mine = shown?.sender_id === meId;
  const myReaction = shown?.reactions.find((reaction) => reaction.user_id === meId)?.emoji ?? null;
  const canAct = Boolean(shown && shown.id && !shown.deleted_at);

  async function handleReaction(emoji: string) {
    if (!shown || !shown.id || pendingEmoji) return;
    setPendingEmoji(emoji);
    setError(null);
    const saved = await onToggleReaction(shown, emoji);
    if (!saved) {
      setPendingEmoji(null);
      setError(t("chat.reactionError"));
      return;
    }
    setPendingEmoji(null);
    onClose();
  }

  function handleAction(action: "reply" | "edit" | "delete") {
    if (!shown) return;
    if (action === "reply") onReply(shown);
    else if (action === "edit") onEdit(shown);
    else onDelete(shown);
  }

  return (
    <BottomSheet open={Boolean(target)} onClose={onClose} title={t("chat.optionsTitle")}>
      {shown ? (
        <div className="flex flex-col gap-2 pb-1">
          <div
            role="group"
            aria-label={t("chat.reactionsAria")}
            className="flex items-center justify-between gap-0.5 px-0.5"
          >
            {CHAT_QUICK_REACTIONS.map((emoji) => {
              const active = myReaction === emoji;
              const pending = pendingEmoji === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void handleReaction(emoji)}
                  disabled={!canAct || pendingEmoji !== null}
                  aria-pressed={active}
                  aria-label={active ? t("chat.reactionRemoveAria", { emoji }) : t("chat.reactionAria", { emoji })}
                  aria-busy={pending || undefined}
                  data-reaction-emoji={emoji}
                  className={cn(
                    "press flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-2xl leading-none disabled:cursor-not-allowed disabled:opacity-40",
                    active ? "bg-primary/15 ring-2 ring-primary/40" : "hover:bg-surface",
                  )}
                >
                  <span aria-hidden="true" className={pending ? "opacity-50" : undefined}>
                    {emoji}
                  </span>
                </button>
              );
            })}
          </div>

          {error ? <FormMessage tone="error">{error}</FormMessage> : null}

          <div className="mt-1 flex flex-col">
            <button
              type="button"
              onClick={() => handleAction("reply")}
              disabled={!canAct}
              data-message-action="reply"
              className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-[15px] font-medium text-foreground hover:bg-surface disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ReplyIcon className="h-5 w-5 shrink-0 text-muted" />
              {t("chat.reply")}
            </button>

            {mine && canAct ? (
              <button
                type="button"
                onClick={() => handleAction("edit")}
                data-message-action="edit"
                className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-[15px] font-medium text-foreground hover:bg-surface"
              >
                <PencilIcon className="h-5 w-5 shrink-0 text-muted" />
                {t("chat.edit")}
              </button>
            ) : null}

            {mine && canAct ? (
              <button
                type="button"
                onClick={() => handleAction("delete")}
                data-message-action="delete"
                className="press flex min-h-12 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left text-[15px] font-medium text-danger hover:bg-danger/10"
              >
                <TrashIcon className="h-5 w-5 shrink-0" />
                {t("chat.delete")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </BottomSheet>
  );
}

interface DeleteMessageSheetProps {
  /** The message pending deletion, or null when closed. */
  target: LocalMessage | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onConfirm: (message: LocalMessage) => void;
}

/**
 * Delete confirmation sheet: Cancel or Delete (danger, spinner + label while
 * the RPC runs). The sheet stays mounted through the exit animation and locks
 * its close controls while busy.
 */
export function DeleteMessageSheet({
  target,
  busy,
  error,
  onClose,
  onConfirm,
}: DeleteMessageSheetProps) {
  const [shown, setShown] = useState<LocalMessage | null>(target);

  useEffect(() => {
    if (target) setShown(target);
  }, [target]);

  return (
    <BottomSheet
      open={Boolean(target)}
      onClose={onClose}
      title={t("chat.deleteTitle")}
      busy={busy}
    >
      <div className="flex flex-col gap-3 pb-1">
        <p className="px-1 text-[15px] leading-relaxed text-muted">{t("chat.deleteBody")}</p>
        {error ? <FormMessage tone="error">{error}</FormMessage> : null}
        <div className="mt-1 flex gap-2">
          <div className="min-w-0 flex-1">
            <ActionButton variant="secondary" onClick={onClose} disabled={busy}>
              {t("chat.cancel")}
            </ActionButton>
          </div>
          <div className="min-w-0 flex-1">
            <ActionButton
              variant="danger"
              onClick={() => {
                if (shown) onConfirm(shown);
              }}
              loading={busy}
              loadingText={t("chat.deleting")}
              data-confirm-delete="true"
            >
              {t("chat.delete")}
            </ActionButton>
          </div>
        </div>
      </div>
    </BottomSheet>
  );
}
