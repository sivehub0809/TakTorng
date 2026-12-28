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

import {
  enablePushNotifications,
  getNotificationPermission,
  PushError,
  pushSupported,
  syncPushSubscription,
  type EnablePushResult,
  type PushErrorCode,
} from "@/lib/push/client";

export type PushStatus =
  | "loading"
  | "unsupported"
  | "denied"
  | "off"
  | "enabled"
  | "error";

interface PushContextValue {
  status: PushStatus;
  busy: boolean;
  /** Ask for permission (if needed), subscribe and save; a no-op re-sync when already on. */
  enable: () => Promise<EnablePushResult>;
}

const PushContext = createContext<PushContextValue | null>(null);

interface PushProviderProps {
  userId: string | null;
  children: ReactNode;
}

/**
 * Owns this browser's Web Push permission/subscription state for the
 * signed-in user. On load and whenever the page becomes visible it syncs an
 * already-granted subscription with the server without prompting. Permission
 * is only ever requested from the notification button's click handler.
 */
export function PushProvider({ userId, children }: PushProviderProps) {
  const [status, setStatus] = useState<PushStatus>("loading");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const statusRef = useRef<PushStatus>("loading");
  statusRef.current = status;

  useEffect(() => {
    let cancelled = false;

    if (!userId) {
      setStatus("off");
      return;
    }
    if (!pushSupported()) {
      setStatus("unsupported");
      return;
    }
    const permission = getNotificationPermission();
    if (permission === "unsupported") {
      setStatus("unsupported");
      return;
    }
    if (permission === "denied") {
      setStatus("denied");
      return;
    }
    if (permission === "default") {
      setStatus("off");
      return;
    }

    // Permission is already granted (e.g. from an earlier visit): make sure
    // this device still has a subscription saved for the current account.
    setStatus("loading");
    void (async () => {
      try {
        const result = await syncPushSubscription();
        if (!cancelled) setStatus(result.enabled ? "enabled" : "off");
      } catch (error) {
        if (cancelled) return;
        if (error instanceof PushError && error.code === "unsupported") {
          setStatus("unsupported");
        } else if (error instanceof PushError && error.code === "denied") {
          setStatus("denied");
        } else {
          setStatus("error");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;

    const syncWhenVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (!pushSupported()) {
        setStatus("unsupported");
        return;
      }
      const permission = getNotificationPermission();
      if (permission === "unsupported") {
        setStatus("unsupported");
        return;
      }
      if (permission === "denied") {
        setStatus("denied");
        return;
      }
      if (permission === "default") {
        if (!busyRef.current) setStatus("off");
        return;
      }
      if (busyRef.current) return;

      void (async () => {
        try {
          const result = await syncPushSubscription();
          if (!busyRef.current) setStatus(result.enabled ? "enabled" : "off");
        } catch (error) {
          if (busyRef.current) return;
          if (error instanceof PushError && error.code === "unsupported") {
            setStatus("unsupported");
          } else if (error instanceof PushError && error.code === "denied") {
            setStatus("denied");
          } else if (statusRef.current !== "enabled") {
            setStatus("error");
          }
        }
      })();
    };

    document.addEventListener("visibilitychange", syncWhenVisible);
    return () => document.removeEventListener("visibilitychange", syncWhenVisible);
  }, [userId]);

  const enable = useCallback(async (): Promise<EnablePushResult> => {
    if (!userId) return { ok: false, code: "save_failed" };
    if (busyRef.current) return { ok: false, code: "dismissed" };

    if (!pushSupported()) {
      setStatus("unsupported");
      return { ok: false, code: "unsupported" };
    }
    if (getNotificationPermission() === "denied") {
      setStatus("denied");
      return { ok: false, code: "denied" };
    }

    busyRef.current = true;
    setBusy(true);
    try {
      if (statusRef.current === "enabled" && getNotificationPermission() === "granted") {
        try {
          const result = await syncPushSubscription();
          if (result.enabled) {
            setStatus("enabled");
            return { ok: true, alreadyOn: true };
          }
          setStatus("off");
          return { ok: false, code: "dismissed" };
        } catch (error) {
          const code: PushErrorCode =
            error instanceof PushError ? error.code : "subscribe_failed";
          if (code === "unsupported") setStatus("unsupported");
          else if (code === "denied") setStatus("denied");
          else setStatus("error");
          return { ok: false, code };
        }
      }

      const result = await enablePushNotifications();
      if (result.ok) {
        setStatus("enabled");
      } else if (result.code === "denied") {
        setStatus("denied");
      } else if (result.code === "unsupported") {
        setStatus("unsupported");
      } else if (result.code === "dismissed") {
        const permission = getNotificationPermission();
        setStatus(
          permission === "denied" ? "denied" : permission === "unsupported" ? "unsupported" : "off",
        );
      } else {
        setStatus("error");
      }
      return result;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [userId]);

  const value = useMemo<PushContextValue>(
    () => ({ status, busy, enable }),
    [busy, enable, status],
  );

  return <PushContext.Provider value={value}>{children}</PushContext.Provider>;
}

export function usePush(): PushContextValue {
  const context = useContext(PushContext);
  if (!context) {
    throw new Error("usePush must be used inside PushProvider");
  }
  return context;
}
