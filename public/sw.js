const CACHE_PREFIX = 'wellwith-os-shell-';
// Bump this when the offline shell or its precache strategy changes.
const CACHE_NAME = CACHE_PREFIX + 'v4';
const APP_BASE = new URL('./', self.registration.scope);
const APP_SHELL = APP_BASE.toString();
const BUILD_MANIFEST = new URL('.vite/manifest.json', APP_BASE).toString();

function addManifestAssets(manifest) {
  const entries = Object.entries(manifest || {});
  const mainEntry = entries.find(([key, value]) => key.endsWith('/src/main.ts') || key === 'src/main.ts' || value?.isEntry && /main\.[jt]s$/.test(key));
  const posEntry = entries.find(([key]) => key.endsWith('/modules/pos/PosHome.svelte') || key === 'src/modules/pos/PosHome.svelte');
  const assets = new Set();

  function visit(key, visited = new Set()) {
    if (!key || visited.has(key)) return;
    visited.add(key);
    const entry = manifest[key];
    if (!entry) return;
    if (entry.file) assets.add(entry.file);
    for (const file of [...(entry.css || []), ...(entry.assets || [])]) assets.add(file);
    for (const dependency of entry.imports || []) visit(dependency, visited);
    // Only expand dynamic imports beneath the POS entry. This keeps the
    // offline installation focused on the app shell and exhibition billing.
    if (key === posEntry?.[0]) {
      for (const dependency of entry.dynamicImports || []) visit(dependency, visited);
    }
  }

  if (mainEntry) visit(mainEntry[0]);
  if (posEntry) visit(posEntry[0]);
  return [...assets].map(file => new URL(file, APP_BASE).toString());
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.add(new Request(APP_SHELL, { cache: 'reload' }));

    // Vite's build manifest lets the worker precache the application entry
    // and the lazy-loaded POS module before the device loses connectivity.
    try {
      const response = await fetch(BUILD_MANIFEST, { cache: 'no-store' });
      if (response.ok) {
        const manifest = await response.json();
        const urls = addManifestAssets(manifest);
        await Promise.all(urls.map(async url => {
          try {
            const asset = await fetch(new Request(url, { cache: 'reload' }));
            if (asset.ok && asset.type !== 'opaque') await cache.put(url, asset);
          } catch {
            // A failed optional asset must not prevent the basic app shell
            // from installing. Readiness checks will report missing POS data.
          }
        }));
      }
    } catch {
      // Keep the app shell available even if a deployment omits its manifest.
    }

    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/__/') || /firestore|firebase|googleapis|identitytoolkit/i.test(url.hostname + url.pathname)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(APP_SHELL, response.clone());
        }
        return response;
      } catch {
        return (await caches.match(APP_SHELL)) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.includes('/assets/')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return cached || Response.error();
      }
    })());
  }
});
