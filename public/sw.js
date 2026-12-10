// Service worker of the web build. Two jobs:
//
// - Images and video inside the WebDAV share cannot send credentials, so GETs
//   below the share get the page's `Authorization` header added. The header is
//   asked for per request and never stored here: the password lives only in
//   the page's sessionStorage.
// - The app shell is cached so the home-screen app starts offline. Document
//   content is not cached here; the app keeps its own offline index.

const SHELL_CACHE = 'shell-v1';
const scope = new URL(self.registration.scope);
const davPrefix = new URL(self.location.href).searchParams.get('dav')?.replace(/\/+$/, '') ?? null;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.add(scope.href)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key !== SHELL_CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

// What the page loaded before this worker controlled it never passed through
// the fetch handler; the page sends the list so a first visit is enough to
// start offline next time.
self.addEventListener('message', (event) => {
  const data = event.data;
  if (data?.type !== 'cache-shell' || !Array.isArray(data.urls)) return;
  const urls = data.urls.filter((url) => typeof url === 'string' && url.startsWith(scope.href));
  event.waitUntil(caches.open(SHELL_CACHE).then(async (cache) => {
    for (const url of urls) {
      if (!(await cache.match(url))) await cache.add(url).catch(() => undefined);
    }
  }));
});

function askForAuth(client) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(null), 3000);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(typeof event.data === 'string' ? event.data : null);
    };
    client.postMessage({ type: 'dav-auth' }, [channel.port2]);
  });
}

async function authFor(clientId) {
  const own = clientId ? await self.clients.get(clientId) : null;
  const clients = own ? [own] : await self.clients.matchAll({ type: 'window' });
  for (const client of clients) {
    const header = await askForAuth(client);
    if (header) return header;
  }
  return null;
}

async function davGet(event) {
  const request = event.request;
  const header = await authFor(event.clientId || event.resultingClientId);
  if (!header) return fetch(request);
  const headers = new Headers({ Authorization: header });
  const range = request.headers.get('Range');
  if (range) headers.set('Range', range);
  // A fresh request: an <img> request is `no-cors`, which would drop the
  // Authorization header.
  return fetch(request.url, { headers, credentials: 'omit', cache: 'no-store' });
}

async function shellNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(scope.href, response.clone());
    return response;
  } catch (err) {
    const cached = await cache.match(scope.href);
    if (cached) return cached;
    throw err;
  }
}

async function cachedAsset(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== scope.origin || request.method !== 'GET') return;

  const inDav = davPrefix !== null && (url.pathname === davPrefix || url.pathname.startsWith(`${davPrefix}/`));
  if (inDav) {
    if (!request.headers.has('Authorization')) event.respondWith(davGet(event));
    return;
  }
  if (!url.pathname.startsWith(scope.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(shellNavigation(request));
    return;
  }
  // Build output under `assets/` carries a content hash, so a cached copy is
  // never stale; everything else in the shell is small and re-fetched.
  if (url.pathname.startsWith(`${scope.pathname}assets/`)) {
    event.respondWith(cachedAsset(request));
    return;
  }
  event.respondWith(fetch(request).then(async (response) => {
    if (response.ok) await (await caches.open(SHELL_CACHE)).put(request, response.clone());
    return response;
  }).catch(async () => (await caches.match(request)) ?? Response.error()));
});
