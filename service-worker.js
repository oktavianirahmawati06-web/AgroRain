const CACHE_VERSION = "agrorain-shell-v1";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/style.css",
  "/script.js",
  "/manifest.json",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
];

/**
 * Menentukan apakah request menuju endpoint API sensor atau server Blynk.
 * Respons API sensor TIDAK BOLEH pernah disimpan ke dalam cache.
 */
function isSensorApiRequest(url) {
  if (url.pathname.startsWith("/.netlify/functions/")) {
    return true;
  }
  if (url.pathname.startsWith("/api/")) {
    return true;
  }
  if (url.hostname.includes("blynk")) {
    return true;
  }
  return false;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") {
    return;
  }

  const url = new URL(request.url);

  // Jangan pernah meng-cache atau mencegat respons API sensor.
  if (isSensorApiRequest(url) || request.cache === "no-store") {
    return;
  }

  // Hanya cache aset statis same-origin.
  if (url.origin !== self.location.origin) {
    return;
  }

  // Untuk navigasi HTML: Network-first dengan fallback shell offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.ok) {
            const copy = networkResponse.clone();
            caches
              .open(CACHE_VERSION)
              .then((cache) => cache.put("/index.html", copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Untuk aset statis lainnya: Cache-first lalu perbarui dari jaringan di latar belakang.
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (
            networkResponse &&
            networkResponse.ok &&
            networkResponse.type === "basic"
          ) {
            const copy = networkResponse.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
