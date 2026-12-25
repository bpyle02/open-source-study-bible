const CACHE_NAME = "ossb-reading-v1";
const SHELL_ASSETS = ["/", "/manifest.webmanifest", "/icon.svg"];
const CACHEABLE_API_PATHS = [
  /^\/api\/v1\/library$/,
  /^\/api\/v1\/sources$/,
  /^\/api\/v1\/bibles\/[^/]+\/books$/,
  /^\/api\/v1\/bibles\/[^/]+\/[^/]+\/\d+$/,
  /^\/api\/v1\/commentaries\/[^/]+\/\d+$/,
  /^\/api\/v1\/introductions\/[^/]+$/,
  /^\/api\/v1\/footnotes\/[^/]+\/[^/]+\/\d+$/,
  /^\/api\/v1\/cross-references\/[^/]+\/\d+/,
  /^\/api\/v1\/cross-reference-notes\/[^/]+\/\d+$/,
  /^\/api\/v1\/interlinear\/[^/]+\/\d+\/\d+$/,
  /^\/api\/v1\/lexicon\/[HG]\d+$/,
  /^\/api\/v1\/sermons\/[^/]+\/\d+$/,
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  const isReadingApi = CACHEABLE_API_PATHS.some((pattern) => pattern.test(url.pathname));
  const isAppShell = url.pathname === "/" || url.pathname.endsWith(".js") || url.pathname.endsWith(".css");
  if (!isReadingApi && !isAppShell) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request);
      if (response.ok && (isReadingApi || isAppShell)) {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      return (await cache.match(request)) ?? new Response("This page has not been cached for offline reading.", {
        status: 503,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
  })());
});
