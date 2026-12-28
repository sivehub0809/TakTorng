/**
 * Browser-side Web Push helpers: service worker registration, subscription
 * creation and syncing with the signed-in user's server row.
 *
 * Nothing here prompts for permission on its own. Permission is only
 * requested from a user gesture (the notification button); background syncs
 * run only when the browser has already granted permission.
 */

const SERVICE_WORKER_PATH = "/sw.js";

let serviceWorkerPromise: Promise<ServiceWorkerRegistration | null> | null = null;

export type PushErrorCode =
  | "unsupported"
  | "denied"
  | "dismissed"
  | "not_configured"
  | "registration_failed"
  | "subscribe_failed"
  | "save_failed"
  | "network";

export class PushError extends Error {
  code: PushErrorCode;

  constructor(code: PushErrorCode) {
    super(code);
    this.name = "PushError";
    this.code = code;
  }
}

/** True when this browser exposes everything Web Push needs in a secure context. */
export function pushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext !== false &&
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

/** Current browser permission, or "unsupported" when Web Push is unavailable. */
export function getNotificationPermission(): NotificationPermission | "unsupported" {
  if (!pushSupported()) return "unsupported";
  try {
    return Notification.permission;
  } catch {
    return "unsupported";
  }
}

/** Register the app service worker once; returns null where unavailable. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }
  if (!serviceWorkerPromise) {
    serviceWorkerPromise = navigator.serviceWorker
      .register(SERVICE_WORKER_PATH, { scope: "/" })
      .catch(() => {
        // Allow a later call to retry a transient registration failure.
        serviceWorkerPromise = null;
        return null;
      });
  }
  return serviceWorkerPromise;
}

/**
 * Resolve a registration that already has an active worker. A freshly
 * registered worker is still installing/activating for a moment, and both
 * showNotification() and pushManager.subscribe() need the active worker.
 */
export async function getActiveServiceWorkerRegistration(): Promise<ServiceWorkerRegistration | null> {
  const registration = await registerServiceWorker();
  if (!registration) return null;
  if (registration.active) return registration;
  try {
    const active = await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 3000)),
    ]);
    if (active) return active as ServiceWorkerRegistration;
    return registration.active ? registration : null;
  } catch {
    return null;
  }
}

export interface PushKeyInfo {
  publicKey: string | null;
  configured: boolean;
}

/** Read the server's VAPID public key (and whether push is configured). */
export async function fetchPushPublicKey(): Promise<PushKeyInfo> {
  let response: Response;
  try {
    response = await fetch("/api/push/public-key", {
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch {
    throw new PushError("network");
  }
  if (!response.ok) throw new PushError("not_configured");
  const data = (await response.json().catch(() => null)) as
    | { publicKey?: unknown; configured?: unknown }
    | null;
  const publicKey =
    data && typeof data.publicKey === "string" && data.publicKey.trim() ? data.publicKey : null;
  return { publicKey, configured: Boolean(data?.configured) && Boolean(publicKey) };
}

/** Convert a URL-safe base64 VAPID key into the bytes PushManager expects. */
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

function sameApplicationServerKey(
  existing: ArrayBuffer | null | undefined,
  expected: Uint8Array<ArrayBuffer>,
): boolean {
  if (!existing) return false;
  const existingBytes = new Uint8Array(existing);
  if (existingBytes.length !== expected.length) return false;
  for (let index = 0; index < existingBytes.length; index += 1) {
    if (existingBytes[index] !== expected[index]) return false;
  }
  return true;
}

interface SubscriptionPayload {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

function toSubscriptionPayload(subscription: PushSubscription): SubscriptionPayload {
  const json = subscription.toJSON();
  const endpoint = json.endpoint ?? subscription.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) throw new PushError("subscribe_failed");
  return { endpoint, keys: { p256dh, auth } };
}

interface SaveResult {
  saved: boolean;
}

async function saveSubscription(
  subscription: PushSubscription,
  previousEndpoint?: string | null,
): Promise<SaveResult> {
  let response: Response;
  try {
    response = await fetch("/api/push/subscriptions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        subscription: toSubscriptionPayload(subscription),
        previousEndpoint: previousEndpoint || undefined,
      }),
    });
  } catch {
    throw new PushError("network");
  }
  if (!response.ok) throw new PushError("save_failed");
  return { saved: true };
}

async function getOrCreateSubscription(publicKey: string): Promise<{
  subscription: PushSubscription;
  created: boolean;
  previousEndpoint: string | null;
}> {
  const registration = await getActiveServiceWorkerRegistration();
  if (!registration || !registration.pushManager) throw new PushError("registration_failed");

  const keyBytes = urlBase64ToUint8Array(publicKey);
  let subscription = await registration.pushManager.getSubscription().catch(() => null);
  let previousEndpoint: string | null = null;
  let created = false;

  if (subscription) {
    const keyMatches = sameApplicationServerKey(
      subscription.options?.applicationServerKey,
      keyBytes,
    );
    if (!keyMatches) {
      previousEndpoint = subscription.endpoint;
      try {
        await subscription.unsubscribe();
      } catch {
        // Even if local unsubscribe fails, the server row is replaced below.
      }
      subscription = null;
    }
  }

  if (!subscription) {
    try {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes,
      });
      created = true;
    } catch {
      throw new PushError("subscribe_failed");
    }
  }

  return { subscription, created, previousEndpoint };
}

export type EnablePushResult =
  | { ok: true; alreadyOn: boolean }
  | { ok: false; code: PushErrorCode };

/**
 * Ask for notification permission (if needed), create or reuse this device's
 * push subscription and save it for the signed-in user. Must be called from a
 * user gesture.
 */
export async function enablePushNotifications(): Promise<EnablePushResult> {
  if (!pushSupported()) return { ok: false, code: "unsupported" };

  let permission = Notification.permission;
  if (permission === "denied") return { ok: false, code: "denied" };

  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      return { ok: false, code: "dismissed" };
    }
    if (permission === "denied") return { ok: false, code: "denied" };
    if (permission !== "granted") return { ok: false, code: "dismissed" };
  }

  try {
    const { publicKey, configured } = await fetchPushPublicKey();
    if (!configured || !publicKey) return { ok: false, code: "not_configured" };
    const { subscription, created, previousEndpoint } = await getOrCreateSubscription(publicKey);
    await saveSubscription(subscription, previousEndpoint);
    return { ok: true, alreadyOn: !created };
  } catch (error) {
    if (error instanceof PushError) return { ok: false, code: error.code };
    return { ok: false, code: "subscribe_failed" };
  }
}

/**
 * Background/lifecycle sync: when permission is already granted, make sure a
 * subscription exists and its endpoint/keys are stored on the server. Never
 * prompts. Throws PushError so callers can distinguish off/denied/error.
 */
export async function syncPushSubscription(): Promise<{ enabled: boolean }> {
  if (!pushSupported()) throw new PushError("unsupported");
  const permission = Notification.permission;
  if (permission === "denied") throw new PushError("denied");
  if (permission !== "granted") return { enabled: false };

  try {
    const { publicKey, configured } = await fetchPushPublicKey();
    if (!configured || !publicKey) throw new PushError("not_configured");
    const { subscription, previousEndpoint } = await getOrCreateSubscription(publicKey);
    await saveSubscription(subscription, previousEndpoint);
    return { enabled: true };
  } catch (error) {
    if (error instanceof PushError) throw error;
    throw new PushError("subscribe_failed");
  }
}

/**
 * Best-effort logout cleanup: remove this device's subscription row for the
 * current account without unsubscribing the browser endpoint itself (so the
 * next account can reuse it without a fresh consent prompt).
 */
export async function releasePushSubscription(): Promise<boolean> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return false;
  try {
    const registration = await navigator.serviceWorker.getRegistration("/");
    if (!registration || !registration.pushManager) return false;
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription) return false;
    const response = await fetch("/api/push/subscriptions", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
