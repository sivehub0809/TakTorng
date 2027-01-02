"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";

import { authenticateRealtime, removeChannelsForTopic } from "@/lib/chat/realtime";
import {
  PRESENCE_HEARTBEAT_MS,
  PRESENCE_ONLINE_MS,
  derivePresence,
  type PresenceState,
} from "@/lib/presence/format";
import { fetchPresenceRows, touchPresence, type PresenceRow } from "@/lib/presence/query";
import { createClient } from "@/lib/supabase/client";

interface PresenceContextValue {
  /** Last-seen ISO timestamps keyed by user id (only fetched/known ids). */
  presence: Record<string, string>;
  now: number;
  /** Request presence for these user ids (batched, cached). */
  ensureUsers: (userIds: string[]) => void;
}

const PresenceContext = createContext<PresenceContextValue | null>(null);

const FLUSH_MS = 40;

/**
 * App-wide presence store: heartbeats the signed-in user while the tab is
 * visible and keeps a live map of other users' last-seen timestamps from
 * Postgres + Realtime. If the presence migration is not applied yet every call
 * fails silently and components simply hide the status.
 */
export function PresenceProvider({
  userId,
  children,
}: {
  userId: string | null;
  children: ReactNode;
}) {
  const [presence, setPresence] = useState<Record<string, string>>({});
  const [now, setNow] = useState(() => Date.now());

  const requestedRef = useRef<Set<string>>(new Set());
  const pendingRef = useRef<Set<string>>(new Set());
  const flushTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const ensuredIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (flushTimerRef.current !== null) window.clearTimeout(flushTimerRef.current);
    };
  }, []);

  // Refresh relative labels (minutes/hours/days) without hammering renders.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const applyRows = useCallback((rows: PresenceRow[]) => {
    if (!mountedRef.current || rows.length === 0) return;
    setPresence((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const row of rows) {
        if (next[row.user_id] !== row.last_seen_at) {
          next[row.user_id] = row.last_seen_at;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, []);

  const flushPending = useCallback(() => {
    flushTimerRef.current = null;
    const ids = Array.from(pendingRef.current);
    pendingRef.current.clear();
    if (ids.length === 0) return;
    const supabase = createClient();
    void fetchPresenceRows(supabase, ids)
      .then((rows) => {
        // Keep ids known so we do not refetch them on every render.
        applyRows(rows);
      })
      .catch(() => {
        // Presence table may not be migrated yet; allow a later retry.
        for (const id of ids) requestedRef.current.delete(id);
      });
  }, [applyRows]);

  const ensureUsers = useCallback(
    (userIds: string[]) => {
      let added = false;
      for (const id of userIds) {
        if (!id) continue;
        ensuredIdsRef.current.add(id);
        if (requestedRef.current.has(id)) continue;
        requestedRef.current.add(id);
        pendingRef.current.add(id);
        added = true;
      }
      if (!added) return;
      if (flushTimerRef.current === null) {
        flushTimerRef.current = window.setTimeout(flushPending, FLUSH_MS);
      }
    },
    [flushPending],
  );

  // Heartbeat: touch immediately on mount/visibility, then every 20s while the
  // tab stays visible. Hidden tabs stop heartbeating so status becomes offline.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const supabase = createClient();

    const touch = () => {
      if (document.visibilityState !== "visible") return;
      void touchPresence(supabase)
        .then((stamp) => {
          if (cancelled) return;
          const value = stamp ?? new Date().toISOString();
          setPresence((prev) =>
            prev[userId] === value ? prev : { ...prev, [userId]: value },
          );
          setNow(Date.now());
        })
        .catch(() => {
          // Missing migration or offline: status UI stays hidden.
        });
    };

    touch();
    const timer = window.setInterval(touch, PRESENCE_HEARTBEAT_MS);
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        touch();
        // Refresh cached timestamps after returning to the tab.
        const ids = Array.from(ensuredIdsRef.current);
        if (ids.length > 0) {
          for (const id of ids) requestedRef.current.delete(id);
          ensureUsers(ids);
        }
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) touch();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [ensureUsers, userId]);

  // Live updates for any presence row. RLS lets every signed-in user read the
  // table, so a single postgres_changes subscription covers all peers.
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    const supabase = createClient();
    const topic = `presence-${userId}`;

    void (async () => {
      await authenticateRealtime(supabase);
      if (cancelled) return;
      await removeChannelsForTopic(supabase, topic);
      if (cancelled) return;

      channel = supabase
        .channel(topic)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "user_presence" },
          (payload) => {
            if (cancelled) return;
            const row = payload.new as { user_id?: unknown; last_seen_at?: unknown } | null;
            if (
              row &&
              typeof row.user_id === "string" &&
              typeof row.last_seen_at === "string"
            ) {
              applyRows([{ user_id: row.user_id, last_seen_at: row.last_seen_at }]);
            }
          },
        )
        .subscribe();
    })();

    return () => {
      cancelled = true;
      const current = channel;
      channel = null;
      if (current) void supabase.removeChannel(current);
    };
  }, [applyRows, userId]);

  const value = useMemo<PresenceContextValue>(
    () => ({ presence, now, ensureUsers }),
    [ensureUsers, now, presence],
  );

  return <PresenceContext.Provider value={value}>{children}</PresenceContext.Provider>;
}

/** Subscribe to one user's presence; returns known/online/label. */
export function usePresence(userId: string | null | undefined): PresenceState {
  const context = useContext(PresenceContext);
  const ensureUsers = context?.ensureUsers;
  const presence = context?.presence;
  const now = context?.now ?? 0;

  useEffect(() => {
    if (userId && ensureUsers) ensureUsers([userId]);
  }, [ensureUsers, userId]);

  return useMemo(() => {
    if (!userId || !presence) {
      return { known: false, online: false, lastSeenAt: null, label: null };
    }
    return derivePresence(presence[userId], now || Date.now());
  }, [now, presence, userId]);
}

/** True within the online window (exposed for tests/helpers). */
export function isPresenceOnline(lastSeenAt: string | null | undefined, now: number): boolean {
  return derivePresence(lastSeenAt, now).online;
}

export { PRESENCE_ONLINE_MS };
