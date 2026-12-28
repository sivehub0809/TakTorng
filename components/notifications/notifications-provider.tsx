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

import { fetchUnreadNotificationCount } from "@/lib/notifications/query";
import { createClient } from "@/lib/supabase/client";

interface NotificationsContextValue {
  /** Exact number of unread notifications for the signed-in user. */
  unreadCount: number;
  setUnreadCount: Dispatch<SetStateAction<number>>;
  /** Refetch the exact unread count from the database (best effort). */
  refreshUnread: () => Promise<void>;
  /** Subscribe to newly inserted notifications; returns an unsubscribe function. */
  subscribeNew: (listener: () => void) => () => void;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null);

/** Unique suffix per provider mount so a channel pending removal is never reused. */
let channelInstance = 0;

interface NotificationsProviderProps {
  userId: string | null;
  initialUnreadCount: number;
  children: ReactNode;
}

/**
 * Keeps the unread badge in sync across the tab layout and opens one Realtime
 * channel per signed-in user. Because notifications are inserted by database
 * triggers on other users' actions, the INSERT subscription bumps the badge
 * right away and asks the inbox to merge the newest page, then confirms the
 * exact count against the database; UPDATE events (marking read, including
 * from another tab) refetch the exact count.
 */
export function NotificationsProvider({
  userId,
  initialUnreadCount,
  children,
}: NotificationsProviderProps) {
  const [unreadCount, setUnreadCount] = useState(initialUnreadCount);
  const listenersRef = useRef<Set<() => void>>(new Set());
  const sequenceRef = useRef(0);
  const instanceRef = useRef<number | null>(null);
  if (instanceRef.current === null) instanceRef.current = ++channelInstance;

  // Keep in sync when the server layout re-renders with a fresh count.
  useEffect(() => {
    setUnreadCount(initialUnreadCount);
  }, [initialUnreadCount]);

  const refreshUnread = useCallback(async () => {
    if (!userId) return;
    const sequence = ++sequenceRef.current;
    try {
      const count = await fetchUnreadNotificationCount(createClient());
      if (sequence === sequenceRef.current) setUnreadCount(count);
    } catch {
      // Keep the current badge; the next event or navigation resyncs it.
    }
  }, [userId]);

  // On mount, confirm the server-seeded count against the database once. This
  // covers restored history entries and changes made while this layout was
  // unmounted (e.g. on a pushed screen); the sequence guard makes sure a newer
  // Realtime event or refresh is never overwritten by this older request.
  useEffect(() => {
    if (userId) void refreshUnread();
  }, [refreshUnread, userId]);

  // Also re-check when the page comes back into view or is restored from the
  // back/forward cache, in case events were missed while this tab was hidden.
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
    let reconcileTimer: number | null = null;
    const supabase = createClient();
    const topic = `notifications-${userId}-${instanceRef.current}`;

    const notifyListeners = () => {
      for (const listener of listenersRef.current) {
        try {
          listener();
        } catch {
          // One failing listener must not stop the others.
        }
      }
    };

    const scheduleReconcile = () => {
      if (reconcileTimer !== null) window.clearTimeout(reconcileTimer);
      reconcileTimer = window.setTimeout(() => {
        reconcileTimer = null;
        if (!cancelled) void refreshUnread();
      }, 150);
    };

    void (async () => {
      // Send the session token before joining so the first postgres_changes
      // subscription is authorized (same pattern as the feed's new-post pill).
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (session?.access_token) await supabase.realtime.setAuth(session.access_token);
      } catch {
        // The channel can still subscribe and pick up auth later.
      }
      if (cancelled) return;

      channel = supabase
        .channel(topic)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications" },
          (payload) => {
            if (cancelled) return;
            const row = payload.new as { recipient_id?: string; read_at?: string | null };
            if (row?.recipient_id !== userId) return;
            // Invalidate any in-flight count refresh that started before this insert.
            sequenceRef.current += 1;
            if (!row.read_at) setUnreadCount((count) => count + 1);
            // Confirm the exact count shortly after, so duplicate or missed
            // deliveries can never leave the badge out of sync with the DB.
            scheduleReconcile();
            notifyListeners();
          },
        )
        .on(
          "postgres_changes",
          { event: "UPDATE", schema: "public", table: "notifications" },
          () => {
            if (cancelled) return;
            void refreshUnread();
          },
        )
        .subscribe((status) => {
          if (cancelled || status !== "SUBSCRIBED") return;
          // Catch notifications inserted between the server render and the
          // Realtime channel (re)joining, or while the connection was down.
          void refreshUnread();
          notifyListeners();
        });
    })();

    return () => {
      cancelled = true;
      if (reconcileTimer !== null) window.clearTimeout(reconcileTimer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [refreshUnread, userId]);

  const subscribeNew = useCallback((listener: () => void) => {
    const listeners = listenersRef.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  const setUnreadCountOptimistic = useCallback<Dispatch<SetStateAction<number>>>((action) => {
    // A local optimistic change (mark one / mark all read) must win over any
    // exact-count refresh that started earlier and would otherwise restore
    // the stale badge number when it resolves.
    sequenceRef.current += 1;
    setUnreadCount(action);
  }, []);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      unreadCount,
      setUnreadCount: setUnreadCountOptimistic,
      refreshUnread,
      subscribeNew,
    }),
    [refreshUnread, setUnreadCountOptimistic, subscribeNew, unreadCount],
  );

  return (
    <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
  );
}

/** Access the tab layout's unread notification count and live subscription. */
export function useNotifications(): NotificationsContextValue {
  const context = useContext(NotificationsContext);
  if (!context) {
    throw new Error("useNotifications must be used inside NotificationsProvider");
  }
  return context;
}
