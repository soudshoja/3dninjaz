/* 3D Ninjaz POS service worker. Scope: /pos/. Keeps the till opening with no signal.
   Never touches /api (the app caches its own catalog and queues sales itself). */
const SHELL = "pos-shell-v1";
const ASSETS = "pos-assets-v1";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(["/pos"])).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, ASSETS].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/")) return;

  // The page itself: network first, cached copy when offline.
  if (req.mode === "navigate" && (url.pathname === "/pos" || url.pathname.startsWith("/pos/"))) {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put("/pos", copy)); }
          return res;
        })
        .catch(() => caches.match("/pos").then((r) => r || Response.error())),
    );
    return;
  }

  // Hashed build files never change: cache first.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/pos-icons/")) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(ASSETS).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
    return;
  }

  // Product photos: show the cached one, refresh in the background.
  if (url.pathname.startsWith("/uploads/") || url.pathname.startsWith("/_next/image")) {
    e.respondWith(
      caches.open(ASSETS).then((c) => c.match(req).then((hit) => {
        const net = fetch(req).then((res) => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
        return hit || net;
      })),
    );
  }
});

/* The page tells the worker what it has already loaded (its build files, the
   product photos). The very first open happens before this worker is in
   control, so without this the app would need a second online open before it
   could start with no signal. */
self.addEventListener("message", (e) => {
  const d = e.data;
  if (!d || d.type !== "precache" || !Array.isArray(d.urls)) return;
  const urls = d.urls.filter((u) => {
    try {
      const x = new URL(u, location.origin);
      return x.origin === location.origin && !x.pathname.startsWith("/api/") &&
        (x.pathname.startsWith("/_next/static/") || x.pathname.startsWith("/pos-icons/") || x.pathname.startsWith("/uploads/") || x.pathname.startsWith("/_next/image"));
    } catch { return false; }
  }).slice(0, 300);
  e.waitUntil(
    caches.open(ASSETS).then((c) => Promise.all(urls.map((u) =>
      c.match(u).then((hit) => hit || fetch(u, { credentials: "same-origin" }).then((res) => { if (res.ok) return c.put(u, res); }).catch(() => {})),
    ))).then(() => caches.open(SHELL)).then((c) => c.match("/pos").then((hit) => hit || fetch("/pos").then((res) => { if (res.ok) return c.put("/pos", res); }).catch(() => {}))),
  );
});
