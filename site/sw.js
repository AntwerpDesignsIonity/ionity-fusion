/* Ionity Fusion - offline shell service worker (Cloudflare Worker static assets) */
const CACHE = "ionity-fusion-shell-v4";
const CORE = [
  "/",
  "/index.html",
  "/download",
  "/agent-manager",
  "/neuro-technology",
  "/pricing",
  "/faq",
  "/compare",
  "/trust",
  "/changelog",
  "/cli",
  "/local-memory",
  "/vault",
  "/mcp",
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
  "/offline.html",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => Promise.all(CORE.map((url) => cache.add(url).catch(() => null)))).then(() => self.skipWaiting())
  );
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
  if (url.pathname.startsWith("/api/")) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => {
            cache.put(req, copy).catch(() => {});
            // Keep a copy keyed by clean path so extensionless offline navigation works too.
            if (url.pathname !== "/") cache.put(new Request(url.pathname), res.clone()).catch(() => {});
          }).catch(() => {});
        }
        return res;
      }).catch(async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(req)) || (await cache.match(url.pathname)) || (await cache.match("/index.html")) || (await cache.match("/offline.html"));
      })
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
