/** Browser notification helpers for live chat alerts (foreground / open-tab). */

import {
  getActiveServiceWorkerRegistration,
  getNotificationPermission,
  pushSupported,
  registerServiceWorker,
} from "@/lib/push/client";

const ICON_PATH = "/icons/icon-192.png";
const BADGE_PATH = "/icons/badge-72.png";

export type ChatAlertPermission = NotificationPermission | "unsupported";

/** True when this browser exposes the Notification API. */
export function chatAlertsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Current browser notification permission, or "unsupported". */
export function getChatAlertPermission(): ChatAlertPermission {
  if (!chatAlertsSupported()) return "unsupported";
  return getNotificationPermission();
}

/**
 * Register the notification-click service worker once. Shared with Web Push
 * so the same worker handles foreground and device notifications.
 */
export function registerChatServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  return registerServiceWorker();
}

/**
 * Ask the browser for notification permission from a user gesture.
 * (The notification button now owns the full Web Push permission + subscribe
 * flow; this helper remains for foreground alerts and compatibility.)
 */
export async function requestChatAlerts(): Promise<ChatAlertPermission> {
  if (!chatAlertsSupported()) return "unsupported";
  try {
    const permission = await Notification.requestPermission();
    if (permission === "granted") await registerChatServiceWorker();
    return permission;
  } catch {
    return getChatAlertPermission();
  }
}

export interface ChatNotificationInput {
  conversationId: string;
  messageId: string;
  title: string;
  body: string;
  /** App-relative URL opened when the notification is clicked. */
  url: string;
}

async function alreadyNotified(
  registration: ServiceWorkerRegistration,
  tag: string,
  messageId: string,
): Promise<boolean> {
  try {
    if (typeof registration.getNotifications !== "function") return false;
    const existing = await registration.getNotifications({ tag });
    return existing.some((notification) => {
      const data = notification.data as { messageId?: unknown } | null | undefined;
      return Boolean(data && data.messageId === messageId);
    });
  } catch {
    return false;
  }
}

/**
 * Show one browser notification when permission has already been granted.
 * Uses the service worker registration where available (required on Android
 * Chrome) and falls back to the Notification constructor. A device push for
 * the same message may arrive at the same moment: both paths use the same tag
 * and message id, and whichever runs second sees the first and skips it.
 * Never throws: alerts are best-effort and must not interrupt the chat UI.
 */
export async function showChatBrowserNotification(input: ChatNotificationInput): Promise<void> {
  if (!chatAlertsSupported() || Notification.permission !== "granted") return;

  const tag = `chat-${input.conversationId}`;
  const data = { url: input.url, messageId: input.messageId };
  const options: NotificationOptions & { renotify?: boolean } = {
    body: input.body,
    icon: ICON_PATH,
    badge: BADGE_PATH,
    tag,
    renotify: true,
    data,
  };

  try {
    const registration = await getActiveServiceWorkerRegistration();
    if (registration) {
      if (await alreadyNotified(registration, tag, input.messageId)) return;
      await registration.showNotification(input.title, options);
      return;
    }
  } catch {
    // Fall through to the page-level Notification below.
  }

  try {
    const notification = new Notification(input.title, options);
    notification.onclick = () => {
      try {
        window.focus();
        window.location.assign(input.url);
      } catch {
        // Navigation is best-effort.
      }
      notification.close();
    };
  } catch {
    // Some browsers require a service worker and reject the constructor.
  }
}

/** Re-exported so callers can check secure-context + Push API support. */
export { pushSupported };
