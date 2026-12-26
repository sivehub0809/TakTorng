/** Browser notification helpers for live chat alerts (foreground / open-tab). */

const SERVICE_WORKER_PATH = "/sw.js";
const ICON_PATH = "/logo.svg";

let serviceWorkerPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export type ChatAlertPermission = NotificationPermission | "unsupported";

/** True when this browser exposes the Notification API. */
export function chatAlertsSupported(): boolean {
  return typeof window !== "undefined" && "Notification" in window;
}

/** Current browser notification permission, or "unsupported". */
export function getChatAlertPermission(): ChatAlertPermission {
  if (!chatAlertsSupported()) return "unsupported";
  try {
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

/**
 * Register the tiny notification-click service worker once. Browsers without
 * service workers (or insecure contexts) resolve to null; callers fall back to
 * a page-level Notification.
 */
export function registerChatServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  if (!serviceWorkerPromise) {
    serviceWorkerPromise = navigator.serviceWorker
      .register(SERVICE_WORKER_PATH, { scope: "/" })
      .catch(() => {
        // Allow a later alert to retry a transient registration failure.
        serviceWorkerPromise = null;
        return null;
      });
  }
  return serviceWorkerPromise;
}

/**
 * Resolve a registration that already has an active worker. A freshly
 * registered worker is still installing/activating for a moment, and
 * showNotification() rejects with "No active registration available" until it
 * activates (on Android Chrome the page-level Notification constructor is not
 * available as a fallback, so the first alert would otherwise be lost).
 */
async function getActiveChatRegistration(): Promise<ServiceWorkerRegistration | null> {
  const registration = await registerChatServiceWorker();
  if (!registration) return null;
  if (registration.active) return registration;
  try {
    const active = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 2000)),
    ]);
    if (active) return active;
    return registration.active ? registration : null;
  } catch {
    return null;
  }
}

/**
 * Ask the browser for notification permission from a user gesture, then
 * register the click handler service worker. Resolves to the resulting
 * permission (or "unsupported").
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

interface ChatNotificationInput {
  conversationId: string;
  messageId: string;
  title: string;
  body: string;
  /** App-relative URL opened when the notification is clicked. */
  url: string;
}

/**
 * Show one browser notification when permission has already been granted.
 * Uses the service worker registration where available (required on Android
 * Chrome) and falls back to the Notification constructor. Never throws: alerts
 * are best-effort and must not interrupt the chat UI.
 */
export async function showChatBrowserNotification(input: ChatNotificationInput): Promise<void> {
  if (getChatAlertPermission() !== "granted") return;

  const options: NotificationOptions & { renotify?: boolean } = {
    body: input.body,
    icon: ICON_PATH,
    badge: ICON_PATH,
    tag: `chat-${input.conversationId}`,
    renotify: true,
    data: { url: input.url },
  };

  try {
    const registration = await getActiveChatRegistration();
    if (registration) {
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
