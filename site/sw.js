/* Ionity Fusion — offline shell service worker (Cloudflare Worker static assets) */
const CACHE = "ionity-fusion-shell-v2";
const CORE = [
  "/",
  "/index.html",
  "/assets/site-app.js",
  "/assets/ionity-wordmark.png",
  "/assets/ionity-fusion-word.png",
  "/assets/app-icon-256.png",
  "/assets/icon-192.png",
  "/assets/icon-512.png",
  "/assets/icon-180.png",
  "/assets/favicon-32.png",
  "/assets/fonts/inter-latin-wght-normal.woff2",
  "/assets/fonts/jetbrains-mono-latin-wght-normal.woff2",
  "/manifest.webmanifest",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put("/index.html", copy)).catch(() => {});
        return res;
      }).catch(() => caches.match("/index.html"))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
