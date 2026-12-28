const ICON_PATH = "/icons/icon-192.png";
const BADGE_PATH = "/icons/badge-72.png";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function sameNotification(existingData, incomingData) {
  if (!existingData || !incomingData) return false;
  if (incomingData.messageId && existingData.messageId) {
    return existingData.messageId === incomingData.messageId;
  }
  if (incomingData.notificationId && existingData.notificationId) {
    return existingData.notificationId === incomingData.notificationId;
  }
  return false;
}

/* Device notifications delivered through Web Push (app closed, backgrounded
   or open). Payloads are composed by /api/push/dispatch. If the page-level
   chat alert already showed a notification for the same message, keep that
   one instead of showing a duplicate. */
self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : "" };
    } catch {
      payload = {};
    }
  }

  const title =
    payload && typeof payload.title === "string" && payload.title.trim()
      ? payload.title
      : "TakTorng";
  const body = payload && typeof payload.body === "string" ? payload.body : "";
  const requestedUrl = payload && typeof payload.url === "string" ? payload.url : "/";
  const url =
    requestedUrl.startsWith("/") && !requestedUrl.startsWith("//") ? requestedUrl : "/";
  const tag =
    payload && typeof payload.tag === "string" && payload.tag ? payload.tag : undefined;
  const incomingData =
    payload && payload.data && typeof payload.data === "object" ? payload.data : {};
  const data = { ...incomingData, url };

  event.waitUntil(
    (async () => {
      try {
        if (tag) {
          const existing = await self.registration.getNotifications({ tag });
          if (existing.some((notification) => sameNotification(notification.data, data))) {
            return;
          }
        }
        await self.registration.showNotification(title, {
          body,
          icon: ICON_PATH,
          badge: BADGE_PATH,
          tag,
          renotify: Boolean(tag),
          data,
        });
      } catch {
        // Notifications are best-effort; a closed/failed display must not throw.
      }
    })(),
  );
});

/* Focus an existing app window (navigating it to the target) or open a new
   one when a notification is clicked. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  let targetUrl = "/chats";
  try {
    const requested = event.notification.data && event.notification.data.url;
    if (typeof requested === "string" && requested.startsWith("/") && !requested.startsWith("//")) {
      targetUrl = requested;
    }
  } catch {
    // Use the chats tab fallback.
  }

  const absoluteUrl = new URL(targetUrl, self.location.origin).href;

  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of windows) {
        if ("focus" in client) {
          try {
            await client.focus();
          } catch {
            // Keep trying to navigate/open below.
          }
          if ("navigate" in client) {
            try {
              await client.navigate(absoluteUrl);
              return;
            } catch {
              // A cross-origin or closing client cannot be navigated.
            }
          }
          return;
        }
      }
      if (self.clients.openWindow) await self.clients.openWindow(absoluteUrl);
    })(),
  );
});

/* The browser rotated the push subscription. Re-subscribe with the current
   VAPID key and save the new endpoint for the signed-in user. */
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil(
    (async () => {
      try {
        const oldSubscription = event.oldSubscription || null;
        let subscription = event.newSubscription || null;

        if (!subscription) {
          let applicationServerKey =
            oldSubscription &&
            oldSubscription.options &&
            oldSubscription.options.applicationServerKey
              ? oldSubscription.options.applicationServerKey
              : null;
          if (!applicationServerKey) {
            const keyResponse = await fetch("/api/push/public-key", { cache: "no-store" });
            if (!keyResponse.ok) return;
            const keyJson = await keyResponse.json();
            if (!keyJson || typeof keyJson.publicKey !== "string" || !keyJson.publicKey) return;
            applicationServerKey = urlBase64ToUint8Array(keyJson.publicKey);
          }
          subscription = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey,
          });
        }

        const body = { subscription: subscription.toJSON() };
        if (oldSubscription && oldSubscription.endpoint) {
          body.previousEndpoint = oldSubscription.endpoint;
        }
        await fetch("/api/push/subscriptions", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(body),
        });
      } catch {
        // The page syncs the existing subscription again when it becomes visible.
      }
    })(),
  );
});
