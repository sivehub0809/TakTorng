"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { fetchUnreadMessageCount } from "@/lib/chat/query";
import {
  authenticateRealtime,
  isRecord,
  mapPayloadMessage,
  parseSeq,
  removeChannelsForTopic,
} from "@/lib/chat/realtime";
import type { ChatRealtimeEvent } from "@/lib/chat/types";
import { createClient } from "@/lib/supabase/client";

interface ChatsContextValue {
  /** Exact total of unread incoming messages across all conversations. */
  unreadCount: number;
  setUnreadCount: Dispatch<SetStateAction<number>>;
  /** Refetch the exact unread count from the database (best effort). */
  refreshUnread: () => Promise<void>;
  /**
   * Listen for live chat events delivered on the caller's private user topic
   * (new messages, read-cursor changes and message edit/delete refresh hints).
   * Returns an unsubscribe function.
   */
  subscribe: (listener: (event: ChatRealtimeEvent) => void) => () => void;
  /** Conversation currently open in a thread (used to suppress duplicate alerts). */
  activeConversationId: string | null;
  setActiveConversationId: Dispatch<SetStateAction<string | null>>;
}

const ChatsContext = createContext<ChatsContextValue | null>(null);

interface ChatsProviderProps {
  userId: string | null;
  initialUnreadCount: number;
  children: ReactNode;
}

/**
 * Keeps the Chats tab badge and chat list in sync. One private Realtime
 * Broadcast channel per signed-in user ("user:<uid>") carries database-sent
 * new-message, read-receipt and edit/delete refresh events; every event bumps
 * the sequence guard, notifies mounted screens and schedules an authoritative
 * recount from the database so duplicate or missed deliveries can never leave
 * the badge wrong. Mount, visibility and bfcache restores also recount.
 */
export function ChatsProvider({ userId, initialUnreadCount, children }: ChatsProviderProps) {
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const listenersRef = useRef<Set<(event: ChatRealtimeEvent) => void>>(new Set());
  const sequenceRef = useRef(0);

  // Keep in sync when the server layout re-renders with a fresh count.
  useEffect(() => {
    setUnreadCount(initialUnreadCount);
  }, [initialUnreadCount]);

  // Drop the active-thread marker when the signed-in user changes.
  useEffect(() => {
    setActiveConversationId(null);
  }, [userId]);

  const refreshUnread = useCallback(async () => {
    if (!userId) return;
    const sequence = ++sequenceRef.current;
    try {
      const count = await fetchUnreadMessageCount(createClient());
      if (sequence === sequenceRef.current) setUnreadCount(count);
    } catch {
      // Keep the current badge; the next event or navigation resyncs it.
    }
  }, [userId]);

  // Confirm the server-seeded count once on mount (covers restored history
  // entries and changes made while this layout was unmounted).
  useEffect(() => {
    if (userId) void refreshUnread();
  }, [refreshUnread, userId]);

  // Re-check when the tab becomes visible again or is restored from bfcache.
  useEffect(() => {
    if (!userId) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshUnread();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void refreshUnread();
    };
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshUnread, userId]);

  useEffect(() => {
    if (!userId) return;

    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let refreshTimer: number | null = null;
    const supabase = createClient();
    const topic = `user:${userId}`;

    const notify = (event: ChatRealtimeEvent) => {
      for (const listener of listenersRef.current) {
        try {
          listener(event);
        } catch {
          // One failing listener must not stop the others.
        }
      }
    };

    const scheduleRefresh = () => {
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        if (!cancelled) void refreshUnread();
      }, 120);
    };

    const handleEvent = (kind: ChatRealtimeEvent["kind"], payload: unknown) => {
      if (cancelled || !isRecord(payload)) return;
      if (payload.for_user_id !== undefined && payload.for_user_id !== userId) return;

      const conversationId =
        typeof payload.conversation_id === "string" ? payload.conversation_id : undefined;

      // Invalidate any in-flight recount that started before this event.
      sequenceRef.current += 1;
      // My own message never changes my unread count; skip the extra query.
      const ownMessage = kind === "message" && payload.sender_id === userId;
      if (!ownMessage) scheduleRefresh();

      if (kind === "message") {
        const message = mapPayloadMessage(payload) ?? undefined;
        notify({
          kind: "message",
          conversation_id: conversationId,
          conversation_kind: payload.conversation_kind === "group" ? "group" : "direct",
          conversation_title:
            typeof payload.conversation_title === "string" ? payload.conversation_title : null,
          sender_id: typeof payload.sender_id === "string" ? payload.sender_id : undefined,
          seq: parseSeq(payload.seq) ?? undefined,
          message,
          sender: message
            ? {
                id: message.sender_id,
                username:
                  typeof payload.sender_username === "string" ? payload.sender_username : "",
                display_name:
                  typeof payload.sender_display_name === "string"
                    ? payload.sender_display_name
                    : "",
                avatar_url:
                  typeof payload.sender_avatar_url === "string"
                    ? payload.sender_avatar_url
                    : null,
              }
            : undefined,
        });
      } else if (kind === "read") {
        notify({
          kind: "read",
          conversation_id: conversationId,
          user_id: typeof payload.user_id === "string" ? payload.user_id : undefined,
          seq: parseSeq(payload.last_read_seq) ?? undefined,
        });
      } else {
        notify({
          kind: "update",
          conversation_id: conversationId,
          message_id: typeof payload.message_id === "string" ? payload.message_id : undefined,
        });
      }
    };

    void (async () => {
      await authenticateRealtime(supabase);
      if (cancelled) return;
      await removeChannelsForTopic(supabase, topic);
      if (cancelled) return;

      channel = supabase
        .channel(topic, { config: { private: true } })
        .on("broadcast", { event: "message" }, (message) => {
          handleEvent("message", message.payload);
        })
        .on("broadcast", { event: "read" }, (message) => {
          handleEvent("read", message.payload);
        })
        .on("broadcast", { event: "update" }, (message) => {
          handleEvent("update", message.payload);
        })
        .subscribe((status) => {
          if (cancelled || status !== "SUBSCRIBED") return;
          // Catch up on anything that arrived between the server render, the
          // mount recount and this subscription (or during a reconnect).
          void refreshUnread();
          notify({ kind: "update" });
          notify({ kind: "ready" });
        });
    })();

    return () => {
      cancelled = true;
      if (refreshTimer !== null) window.clearTimeout(refreshTimer);
      const current = channel;
      channel = null;
      if (current) void supabase.removeChannel(current);
    };
  }, [refreshUnread, userId]);

  const subscribe = useCallback((listener: (event: ChatRealtimeEvent) => void) => {
    const listeners = listenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const value = useMemo<ChatsContextValue>(
    () => ({
      unreadCount,
      setUnreadCount,
      refreshUnread,
      subscribe,
      activeConversationId,
      setActiveConversationId,
    }),
    [
      activeConversationId,
      refreshUnread,
      setActiveConversationId,
      setUnreadCount,
      subscribe,
      unreadCount,
    ],
  );

  return <ChatsContext.Provider value={value}>{children}</ChatsContext.Provider>;
}

/** Access the app shell's unread chat count and live chat subscription. */
export function useChats(): ChatsContextValue {
  const context = useContext(ChatsContext);
  if (!context) {
    throw new Error("useChats must be used inside ChatsProvider");
  }
  return context;
}
