"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { usePush, type PushStatus } from "@/components/push/push-provider";
import { BellIcon, BellOffIcon } from "@/components/ui/icons";
import { Toast } from "@/components/ui/toast";
import { cn } from "@/lib/cn";
import { t, type MessageKey } from "@/lib/i18n";
import type { EnablePushResult } from "@/lib/push/client";

const STATUS_LABEL: Record<PushStatus, MessageKey> = {
  loading: "push.buttonLoading",
  unsupported: "push.buttonUnsupported",
  denied: "push.buttonDenied",
  off: "push.buttonOff",
  enabled: "push.buttonOn",
  error: "push.buttonError",
};

const STATUS_TONE: Record<PushStatus, string> = {
  loading: "text-muted",
  unsupported: "text-muted",
  denied: "text-muted",
  off: "text-foreground",
  enabled: "text-primary",
  error: "text-warning",
};

function isIosDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function toastKeyFor(result: EnablePushResult, wasEnabled: boolean): MessageKey {
  if (result.ok) return result.alreadyOn ? "push.reSynced" : "push.enabled";
  switch (result.code) {
    case "unsupported":
      return isIosDevice() ? "push.unsupportedIos" : "push.unsupported";
    case "denied":
      return "push.denied";
    case "dismissed":
      return "push.dismissed";
    case "not_configured":
      return "push.notConfigured";
    default:
      return wasEnabled ? "push.retryError" : "push.error";
  }
}

/**
 * Persistent bell button shown at the top-right of the main screens (outside
 * the bottom nav). Tapping it enables Web Push for chat messages and feed
 * notifications; tapping it while already on re-syncs the device and confirms
 * with a toast. Blocked/unsupported states remain tappable and explain why.
 */
export function NotificationButton() {
  const { status, busy, enable } = usePush();
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const sequenceRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dismissToast = useCallback(() => setToast(null), []);

  const handleClick = useCallback(async () => {
    if (busy || status === "loading") return;
    const wasEnabled = status === "enabled";
    let result: EnablePushResult;
    try {
      result = await enable();
    } catch {
      result = { ok: false, code: "network" };
    }
    if (!mountedRef.current) return;
    sequenceRef.current += 1;
    setToast({ id: sequenceRef.current, message: t(toastKeyFor(result, wasEnabled)) });
  }, [busy, enable, status]);

  const loading = status === "loading";
  const spinner = busy || loading;
  const Icon = status === "denied" || status === "unsupported" ? BellOffIcon : BellIcon;
  const label = t(STATUS_LABEL[status]);
  const enableAlertsAttr = status === "off" || status === "denied" ? "true" : undefined;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={spinner}
        aria-label={label}
        aria-busy={spinner || undefined}
        data-notification-button="true"
        data-push-status={status}
        data-enable-alerts={enableAlertsAttr}
        className={cn(
          "press relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-surface disabled:cursor-default disabled:opacity-70",
          STATUS_TONE[status],
        )}
      >
        {spinner ? (
          <span
            aria-hidden="true"
            className="h-5 w-5 animate-spin rounded-full border-2 border-muted border-t-transparent motion-reduce:animate-none"
          />
        ) : (
          <Icon className="h-5 w-5" strokeWidth={status === "enabled" ? 2.1 : 1.8} />
        )}
        {status === "enabled" && !spinner ? (
          <span
            aria-hidden="true"
            data-push-indicator="on"
            className="absolute top-2 right-2 h-1.5 w-1.5 rounded-full bg-primary"
          />
        ) : null}
      </button>
      {toast ? (
        <Toast key={toast.id} message={toast.message} onDismiss={dismissToast} />
      ) : null}
    </>
  );
}
