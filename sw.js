const CACHE = "yogakarte-v34";
const FILES = [
  "./",
  "./index.html",
  "./styles.css?v=20",
  "./app.js?v=25",
  "./manifest.webmanifest",
  "./icon-180.png?v=2",
  "./icon-512.png?v=2",
  "./js/isoWeek.js",
  "./js/model.js",
  "./js/stats.js",
  "./js/excel.js",
  "./js/store.js",
  "./js/vault.js",
  "./js/retention.js",
  "./js/xlsxRead.js",
  "./js/importExcel.js",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    fetch(url.href, { cache: "no-store", credentials: "same-origin" })
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});
