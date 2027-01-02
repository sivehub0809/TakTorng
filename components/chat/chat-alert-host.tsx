"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/app/avatar";
import { useChats } from "@/components/chat/chats-provider";
import { XIcon } from "@/components/ui/icons";
import { showChatBrowserNotification } from "@/lib/chat/alerts";
import { decryptChatMessage } from "@/lib/chat/e2ee";
import { messagePreviewText } from "@/lib/chat/messages";
import { fetchConversationsPage, fetchMessagesPage } from "@/lib/chat/query";
import type { ChatRealtimeEvent } from "@/lib/chat/types";
import { t } from "@/lib/i18n";
import { createClient } from "@/lib/supabase/client";

interface ChatAlertState {
  key: string;
  conversationId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
  preview: string;
}

const ALERT_DURATION_MS = 6000;

interface ChatAlertHostProps {
  userId: string | null;
  /** Server render timestamp; messages newer than this missed before subscribe. */
  initialSinceIso: string;
}

/**
 * App-wide incoming-message alert host. Subscribes to the signed-in user's
 * private chat topic; when someone else's message arrives outside the open,
 * visible thread it shows an in-app tappable alert (6s) and, when the browser
 * has granted notification permission, a browser notification that opens the
 * thread on click. Own messages from another tab never alert. Alerts that
 * arrive while the tab is hidden are queued and shown for their full duration
 * once the tab is visible again instead of being discarded.
 *
 * On every (re)subscribe it also fetches messages sent after the server
 * snapshot so a message that lands while the page is loading or reconnecting
 * still alerts (each message alerts at most once per page session).
 */
export function ChatAlertHost({ userId, initialSinceIso }: ChatAlertHostProps) {
  const router = useRouter();
  const { subscribe, activeConversationId } = useChats();
  const [alert, setAlert] = useState<ChatAlertState | null>(null);
  const timerRef = useRef<number | null>(null);
  const activeRef = useRef<string | null>(activeConversationId);
  activeRef.current = activeConversationId;
  const alertedIdsRef = useRef<Set<string>>(new Set());
  const catchingUpRef = useRef(false);
  // Alerts that arrived while the tab was hidden (or while another banner was
  // still on screen) wait here and each gets its full visible duration.
  const queueRef = useRef<ChatAlertState[]>([]);
  const alertRef = useRef<ChatAlertState | null>(null);
  const dequeueRef = useRef<() => void>(() => {});

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const showAlert = useCallback(
    (next: ChatAlertState) => {
      clearTimer();
      alertRef.current = next;
      setAlert(next);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        alertRef.current = null;
        setAlert(null);
        dequeueRef.current();
      }, ALERT_DURATION_MS);
    },
    [clearTimer],
  );

  dequeueRef.current = () => {
    if (document.visibilityState !== "visible" || timerRef.current !== null) return;
    const next = queueRef.current.shift();
    if (next) showAlert(next);
  };

  const dismiss = useCallback(() => {
    clearTimer();
    alertRef.current = null;
    setAlert(null);
    dequeueRef.current();
  }, [clearTimer]);

  // Hidden tabs cannot show a banner, so keep alerts queued and present them
  // (for the full 6s) when the tab becomes visible. If the tab is hidden while
  // a banner is showing, requeue it so it is not silently lost.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        dequeueRef.current();
        return;
      }
      const current = alertRef.current;
      if (current) {
        clearTimer();
        alertRef.current = null;
        setAlert(null);
        queueRef.current.unshift(current);
        if (queueRef.current.length > 6) queueRef.current.length = 6;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [clearTimer]);

  const presentAlert = useCallback(
    async (event: ChatRealtimeEvent) => {
      if (!userId) return;
      const message = event.message;
      if (!message || message.sender_id === userId) return;
      if (alertedIdsRef.current.has(message.id)) return;
      alertedIdsRef.current.add(message.id);

      const sender = event.sender;
      const isGroup = event.conversation_kind === "group";
      const senderName =
        message.sender_display_name ||
        sender?.display_name ||
        message.sender_username ||
        sender?.username ||
        t("chat.someone");
      const conversationId = message.conversation_id;
      const visible = document.visibilityState === "visible";
      const viewingThread = visible && activeRef.current === conversationId;
      if (viewingThread) return;

      // Decrypt encrypted chat alerts with this device's key; any failure falls
      // back to a generic preview so ciphertext is never shown.
      let previewBody: string;
      if (message.e2ee_version === 1) {
        const resolved = await decryptChatMessage(userId, message);
        previewBody = resolved.e2ee_locked
          ? t("push.encryptedMessage")
          : messagePreviewText(resolved.kind, resolved.body) || t("push.encryptedMessage");
        if (document.visibilityState === "visible" && activeRef.current === conversationId) {
          return;
        }
      } else {
        previewBody = messagePreviewText(message.kind, message.body);
      }

      const name = isGroup
        ? event.conversation_title || t("chat.groupFallbackName")
        : senderName;
      const preview = isGroup
        ? t("chat.groupAlertPreview", { sender: senderName, preview: previewBody })
        : previewBody;
      const url = `/chats/${conversationId}`;

      const nextAlert: ChatAlertState = {
        key: `${message.id}:${Date.now()}`,
        conversationId,
        name,
        username: isGroup ? `group-${conversationId}` : (sender?.username ?? ""),
        avatarUrl: isGroup ? null : (sender?.avatar_url ?? null),
        preview,
      };

      if (visible) {
        if (alertRef.current) {
          // One banner at a time; queue the newer one for after the current.
          queueRef.current.push(nextAlert);
          if (queueRef.current.length > 6) queueRef.current.shift();
        } else {
          showAlert(nextAlert);
        }
      } else {
        // A banner in a hidden tab cannot be seen; queue it for when the tab
        // becomes visible and let the browser notification fire now too.
        queueRef.current.push(nextAlert);
        if (queueRef.current.length > 6) queueRef.current.shift();
      }

      void showChatBrowserNotification({
        conversationId,
        messageId: message.id,
        title: name,
        body: preview,
        url,
      });
    },
    [showAlert, userId],
  );

  // Catch up on messages sent after the server snapshot that this page missed
  // between render and the Realtime subscription (or during a reconnect).
  // Runs are best effort and serialized; presentAlert dedupes against live
  // broadcasts by message id.
  const catchUp = useCallback(async () => {
    if (!userId || catchingUpRef.current) return;
    const sinceMs = Date.parse(initialSinceIso);
    if (Number.isNaN(sinceMs)) return;
    catchingUpRef.current = true;
    try {
      const supabase = createClient();
      const page = await fetchConversationsPage(supabase, null);
      for (const conversation of page.conversations) {
        if (conversation.kind !== "group" && conversation.last_message_sender_id === userId) {
          continue;
        }
        if (!(Date.parse(conversation.last_message_at) > sinceMs)) continue;
        const messagesPage = await fetchMessagesPage(supabase, conversation.conversation_id, null);
        const missed = messagesPage.messages
          .filter(
            (message) =>
              message.sender_id !== userId &&
              !message.deleted_at &&
              Date.parse(message.created_at) > sinceMs,
          )
          .reverse();
        for (const message of missed) {
          await presentAlert({
            kind: "message",
            conversation_id: message.conversation_id,
            conversation_kind: conversation.kind,
            conversation_title: conversation.title,
            sender_id: message.sender_id,
            seq: message.seq,
            message,
            sender: {
              id: message.sender_id,
              username: message.sender_username ?? "",
              display_name: message.sender_display_name ?? "",
              avatar_url: message.sender_avatar_url ?? null,
            },
          });
        }
      }
    } catch {
      // Best effort: live broadcasts still cover new messages.
    } finally {
      catchingUpRef.current = false;
    }
  }, [initialSinceIso, presentAlert, userId]);

  useEffect(() => {
    if (!userId) return;

    return subscribe((event) => {
      if (event.kind === "ready") {
        void catchUp();
        return;
      }
      if (event.kind !== "message") return;
      void presentAlert(event);
    });
  }, [catchUp, presentAlert, subscribe, userId]);

  if (!alert) return null;

  return (
    <div
      data-chat-alert="true"
      role="alert"
      className="pointer-events-none fixed top-[calc(0.5rem+env(safe-area-inset-top))] left-1/2 z-[70] w-full max-w-md -translate-x-1/2 px-3"
    >
      <div className="pill-in glass-panel pointer-events-auto flex items-center gap-1 rounded-2xl p-1.5">
        <button
          type="button"
          onClick={() => {
            dismiss();
            router.push(`/chats/${alert.conversationId}`);
          }}
          aria-label={t("chat.alertOpen", { name: alert.name })}
          className="press flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-1.5 py-1 text-left hover:bg-surface"
        >
          <Avatar
            username={alert.username}
            displayName={alert.name}
            avatarUrl={alert.avatarUrl}
            size={40}
          />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm leading-tight font-semibold text-foreground">
              {alert.name}
            </span>
            <span className="mt-0.5 block truncate text-[13px] leading-tight text-muted">
              {alert.preview}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("chat.alertDismiss")}
          className="press flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted hover:bg-surface hover:text-foreground"
        >
          <XIcon className="h-5 w-5" />
        </button>
      </div>
    </div>
  );
}
