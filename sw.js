/* Live Translate - GitHub Pages edition service worker.
 *
 * Strategy:
 *  - Precache the static app shell, docs pages and the WebLLM runtime so an
 *    installed PWA opens and translates offline after the first visit.
 *  - Navigations are network-first, cached per URL, with a cached-shell
 *    fallback for unvisited routes.
 *  - Static assets are cache-first (stale-while-revalidate).
 *  - Same-origin /api/* and /auth/* requests are never cached; in this edition
 *    /api/* is answered by the in-page pages-backend.js shim. User-configured
 *    remote servers are cross-origin and are not touched by this worker.
 *
 * Bump VERSION whenever static assets change so browsers pick up the new files.
 */
const VERSION = 'v1.1.19';
const CACHE_NAME = `lt-v1-${VERSION}`;
const SCOPE_ROOT = new URL('./', self.location.href).href;

const PRECACHE_URLS = [
  './',
  'index.html',
  'manifest.json',
  `static/style.css?v=${VERSION}`,
  `static/pages.css?v=${VERSION}`,
  `static/icons.js?v=${VERSION}`,
  `static/i18n-data.js?v=${VERSION}`,
  `static/i18n.js?v=${VERSION}`,
  `static/phonetics-kanji.js?v=${VERSION}`,
  `static/phonetics.js?v=${VERSION}`,
  `static/api-manager.js?v=${VERSION}`,
  `static/speech-manager.js?v=${VERSION}`,
  `static/keyboard-manager.js?v=${VERSION}`,
  `static/pages-config.js?v=${VERSION}`,
  `static/pages-remote.js?v=${VERSION}`,
  `static/pages-backend.js?v=${VERSION}`,
  `static/webllm.js?v=${VERSION}`,
  `static/opus-mt.js?v=${VERSION}`,
  `static/opus-mt-worker.js?v=${VERSION}`,
  `static/app.js?v=${VERSION}`,
  `static/auth-widget.js?v=${VERSION}`,
  `static/pwa.js?v=${VERSION}`,
  `static/pages-ui.js?v=${VERSION}`,
  `static/icons/icon-192.png?v=${VERSION}`,
  `static/icons/apple-touch-icon.png?v=${VERSION}`,
  `static/icons/icon-512.png?v=${VERSION}`,
  `static/icons/icon-maskable-512.png?v=${VERSION}`,
  `static/docs.css?v=${VERSION}`,
  // The vendored WebLLM runtime is cached up front so translation works
  // offline in an installed PWA. Model weights are cached separately by
  // WebLLM when the user downloads a model once while online.
  `static/vendor/webllm/web-llm.js?v=${VERSION}`,
  // Documentation & legal pages.
  'docs/index.html',
  'docs/PRIVACY_POLICY.html',
  'docs/TERMS_OF_SERVICE.html',
  'docs/ACCEPTABLE_USE_POLICY.html',
  'docs/SECURITY.html',
  'docs/LICENSE.html',
  'docs/CODE_OF_CONDUCT.html',
  'docs/CONTRIBUTING.html',
  'docs/CONFIGURATION.html',
  'docs/DEPLOYMENT.html',
];

const NETWORK_ONLY_PREFIXES = ['/api/', '/socket.io/', '/auth/', '/webllm-models/'];

function isNetworkOnly(pathname) {
  return NETWORK_ONLY_PREFIXES.some((prefix) => pathname.indexOf(prefix) !== -1);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('lt-v1-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Do not intercept requests outside this site's scope (e.g. another repo
  // hosted on the same github.io origin).
  if (!url.pathname.startsWith(new URL(SCOPE_ROOT).pathname)) return;
  if (isNetworkOnly(url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match(SCOPE_ROOT))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
