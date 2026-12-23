/* League Notice service worker (hardening plan 4.2): push notifications and the click-through. The network serves every page. */
/* No fetch listener: an empty one still made some browsers start the worker for
   every request, for nothing. Chrome no longer needs a fetch handler to offer the install prompt.
   */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("push", (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch (err) { data = { title: "League Notice", body: e.data ? e.data.text() : "" }; }
  const title = data.title || "League Notice";
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || "",
    icon: "/icons/leagues-192.png",
    badge: "/icons/leagues-192.png",
    tag: data.tag || undefined,
    data: { url: data.url || "/leagues" },
  }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "/leagues";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ("focus" in c) { c.navigate(url); return c.focus(); } }
    return self.clients.openWindow(url);
  }));
});
