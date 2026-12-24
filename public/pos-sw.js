/* 3D Ninjaz POS service worker. Scope: /pos/. Keeps the till opening with no signal.
   Never touches /api (the app caches its own catalog and queues sales itself). */
const SHELL = "pos-shell-v1";
const ASSETS = "pos-assets-v1";

/* How long an open waits for the store before the saved copy is shown. */
const PATIENCE = 3500;
/* A request that hangs is given up, so it cannot block the next open. */
const GIVE_UP = 20000;

/* Fetch the page AND every build file it needs, and only then save it as the copy
   to open. During a deploy, or on a weak signal, a page can arrive without its
   files, which is a blank screen: such a page is never saved and never shown. */
async function refreshShell() {
  const res = await fetch("/pos", { cache: "no-cache", credentials: "same-origin", signal: AbortSignal.timeout(GIVE_UP) });
  if (!res.ok || res.redirected) throw new Error("page " + res.status);
  const html = await res.clone().text();
  const files = [...new Set(html.match(/\/_next\/static\/[^"'\\\s<>)]+?\.(?:js|css)/g) || [])];
  if (!files.length) throw new Error("page has no files");
  const assets = await caches.open(ASSETS);
  await Promise.all(files.map(async (f) => {
    if (await assets.match(f)) return;
    const r = await fetch(f, { credentials: "same-origin", signal: AbortSignal.timeout(GIVE_UP) });
    if (!r.ok) throw new Error(f + " " + r.status);
    await assets.put(f, r);
  }));
  await (await caches.open(SHELL)).put("/pos", res);
}

const savedShell = () => caches.open(SHELL).then((c) => c.match("/pos"));

self.addEventListener("install", (e) => {
  e.waitUntil(refreshShell().catch(() => {}).then(() => self.skipWaiting()));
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

  // The page itself: the newest complete copy, or the saved one if that takes too long.
  if (req.mode === "navigate" && (url.pathname === "/pos" || url.pathname === "/pos/")) {
    const fresh = refreshShell().catch(() => {});
    e.waitUntil(fresh);
    e.respondWith(
      Promise.race([fresh, new Promise((r) => setTimeout(r, PATIENCE))])
        .then(savedShell)
        .then((hit) => hit || fetch(req)),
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
    ))).then(savedShell).then((hit) => hit || refreshShell().catch(() => {})),
  );
});
