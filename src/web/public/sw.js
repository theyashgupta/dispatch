/** Deliberately registers NO "fetch" listener. See docs/adr/web-notifications.md. */

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data;
  try {
    data = event.data ? event.data.json() : null;
  } catch {
    data = null;
  }
  if (
    data == null ||
    typeof data.title !== "string" ||
    ((typeof data.cardId !== "string" || data.cardId === "") &&
      typeof data.url !== "string")
  ) {
    /**
     * Show a generic fallback instead.
     *
     * @remarks The subscription is userVisibleOnly, so a push that shows nothing spends the browser's
     * silent-push budget and can get the permission revoked. The fixed tag collapses repeated malformed
     * pushes into one notification, and the empty cardId plus scope url route its click to the focus/open
     * path instead of a dead end.
     */
    event.waitUntil(
      self.registration.showNotification("Dispatch", {
        body: "A card needs your input.",
        tag: "dsp-fallback",
        data: { url: self.registration.scope, cardId: "" },
        icon: "/icon-192.png",
      }),
    );
    return;
  }
  /** Changing either tag scheme silently reintroduces double-notify. See docs/adr/web-notifications.md. */
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      tag: data.cardId || "dsp-accounts",
      renotify: true,
      data: { url: data.url, cardId: data.cardId ?? "" },
      icon: "/icon-192.png",
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = event.notification.data?.url;
  const cardId = event.notification.data?.cardId ?? event.notification.tag;
  const hasCard = typeof cardId === "string" && cardId !== "";
  if (!hasCard && typeof url !== "string") return;
  event.waitUntil(
    (async () => {
      const all = await clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      const existing =
        typeof url === "string"
          ? all.find(
              (client) => new URL(client.url).origin === new URL(url).origin,
            )
          : all[0];
      if (existing) {
        try {
          await existing.focus();
        } catch {
          // A browser may refuse focus (no user-activation context).
        }
        if (hasCard) existing.postMessage({ type: "dsp-open-card", cardId });
      } else if (
        typeof url === "string" &&
        new URL(url).origin === self.location.origin
      ) {
        await clients.openWindow(url);
      }
    })(),
  );
});
