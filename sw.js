// The app moved to golemworks.app: this replaces the old worker, unregisters and reloads open windows onto the notice.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) =>
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const windows = await self.clients.matchAll({ type: "window" });
      await self.registration.unregister();
      // Not awaited: a navigation can wait for this activation to finish.
      for (const client of windows) client.navigate(client.url).catch(() => {});
    })(),
  ),
);
