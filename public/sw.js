self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

/* Focus an existing app window (navigating it to the chat) or open a new one
   when a chat notification is clicked. */
self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  let targetUrl = "/chats";
  try {
    const requested = event.notification.data && event.notification.data.url;
    if (typeof requested === "string" && requested.startsWith("/")) {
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
