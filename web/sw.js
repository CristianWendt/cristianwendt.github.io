// Recibe los avisos de "Momento" aunque la app esté cerrada, y guarda la app para que abra sin señal.
const CACHE = "ombligo-v2";
const BASE = ["/", "/app.js", "/logica.js", "/config.js", "/zip.js", "/dos.js", "/estilo.css", "/manifest.webmanifest", "/icono-192.png"];

self.addEventListener("install", (e) => {
self.skipWaiting();
e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).catch(() => {}));
});
self.addEventListener("activate", (e) => e.waitUntil((async () => {
for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
await self.clients.claim();
})()));

// Primero la red (para tener siempre lo último); si no hay señal, lo guardado.
self.addEventListener("fetch", (e) => {
const r = e.request;
const u = new URL(r.url);
if (r.method !== "GET" || u.origin !== location.origin) return;
const clave = r.mode === "navigate" ? "/" : u.pathname;
e.respondWith((async () => {
const c = await caches.open(CACHE);
try {
const resp = await Promise.race([
fetch(r),
new Promise((_, mal) => setTimeout(() => mal(new Error("lento")), 7000)),
]);
if (resp.ok) c.put(clave, resp.clone()).catch(() => {});
return resp;
} catch {
return (await c.match(clave)) ?? Response.error();
}
})());
});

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
