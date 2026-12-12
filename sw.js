// Service worker: guarda la app para abrirla sin conexión. Los datos (API de GitHub) siempre van a la red.
const CACHE = "gestor-v6";
const ARCHIVOS = ["./", "index.html", "styles.css", "app.js", "chat.js", "estrategia.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;           // API de GitHub y fuentes: red
  e.respondWith(
    fetch(e.request).then((r) => {                       // red primero, para tener siempre la última versión
      const copia = r.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copia));
      return r;
    }).catch(() => caches.match(e.request))
  );
});
