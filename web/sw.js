// Recibe los avisos de "Momento" aunque la app esté cerrada. No guarda nada en caché.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data?.json() ?? {}; } catch { /* aviso sin datos */ }
  e.waitUntil(self.registration.showNotification(d.titulo ?? "📸 ¡Momento Ombligo!", {
    body: d.cuerpo ?? "Saca una foto de lo que estás haciendo.",
    tag: d.tag ?? "momento",
    renotify: true,
    icon: "/icono-192.png",
    data: { ver: d.ver ?? "momentos" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const v of ventanas) {
      v.postMessage(e.notification.data?.ver ?? "momentos");
      return v.focus();
    }
    return self.clients.openWindow(`/?ver=${e.notification.data?.ver ?? "momentos"}`);
  })());
});
