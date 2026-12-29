const CACHE_PREFIX = 'wellwith-os-shell-';
// Bump this when the offline shell or its precache strategy changes.
const CACHE_NAME = CACHE_PREFIX + 'v5';
const APP_BASE = new URL('./', self.registration.scope);
const APP_SHELL = APP_BASE.toString();
const BUILD_MANIFEST = new URL('.vite/manifest.json', APP_BASE).toString();

function addManifestAssets(manifest) {
  const entries = Object.entries(manifest || {});
  const posEntry = entries.find(([key]) => key.endsWith('/modules/pos/PosHome.svelte') || key === 'src/modules/pos/PosHome.svelte');
  // Only staff builds need the additional entry detection for offline POS and legacy shop.
  // Keep the dedicated customer store's existing first-install cache behavior.
  const mainEntry = entries.find(([key, value]) => key.endsWith('/src/main.ts') || key === 'src/main.ts' || value?.isEntry && ((posEntry && key === 'index.html') || /main\.[jt]s$/.test(key)));
  // The legacy customer portal was previously embedded in the staff entry.
  // Preserve first-use offline access after worker installation without
  // putting its code back on the staff page’s critical import path.
  const legacyStoreEntry = entries.find(([key, value]) => value?.isDynamicEntry && (key.endsWith('/modules/customerStore/CustomerStore.svelte') || key === 'src/modules/customerStore/CustomerStore.svelte'));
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
  if (posEntry && legacyStoreEntry) visit(legacyStoreEntry[0]);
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

self.addEventListener('push', event => {
  event.waitUntil((async () => {
    let payload = {};
    try { payload = event.data ? event.data.json() : {}; } catch { payload = { notification: { body: event.data?.text?.() ?? 'New WhatsApp message' } }; }
    const data = payload.data || {};
    const notification = payload.notification || {};
    if (['store_order_update','store_support_reply','store_push_test','store_push_campaign'].includes(data.type)) {
      // Customer messages are suppressed unless this device's opt-in binding still matches.
      const preference=await (await caches.open('wellwith-store-push-preference-v1')).match('/__wellwith_store_push_binding__');
      const current=preference?await preference.json().catch(()=>null):null;
      if(!current?.bindingId||current.bindingId!==data.bindingId)return;
      const target=new URL(APP_SHELL);
      target.searchParams.set('store','1');
      if(data.type==='store_order_update'||data.type==='store_support_reply')target.searchParams.set('storeView',data.type==='store_order_update'?'orders':'tickets');
      if((data.type==='store_order_update'||data.type==='store_support_reply')&&typeof data.recordId==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(data.recordId))target.searchParams.set('recordId',data.recordId);
      await self.registration.showNotification(data.type==='store_push_campaign'&&typeof data.title==='string'?data.title.slice(0,60):'WELLWITH Store',{
        body:typeof data.body==='string'?data.body.slice(0,160):'Open WELLWITH Store for your update.',
        icon:new URL('icons/wellwith-store-192-v1.png',APP_BASE).toString(),
        badge:new URL('icons/wellwith-store-badge-96-v1.png',APP_BASE).toString(),
        tag:'store-'+data.type+'-'+String(data.recordId??'').slice(0,128),
        data:{url:target.toString()}
      });return;
    }
    if(data.type==='staff_online_order_paid'){
      const binding=await (await caches.open('wellwith-staff-order-push-v1')).match('/__wellwith_staff_order_push_binding__');
      const current=binding?await binding.json().catch(()=>null):null;
      if(!current?.bindingId||current.bindingId!==data.bindingId||!/^[a-f0-9]{64}$/.test(String(data.alertId??'')))return;
      const target=new URL(APP_SHELL);target.searchParams.set('appOrders','1');
      await self.registration.showNotification('WELLWITH OS',{body:'New paid online order. Open App Orders to review.',tag:'staff-paid-'+data.alertId,icon:new URL('icons/wellwith-icon.svg',APP_BASE).toString(),badge:new URL('icons/wellwith-icon.svg',APP_BASE).toString(),data:{url:target.toString()}});return;
    }
    if (data.type && !['whatsapp_message', 'whatsapp_push_test'].includes(data.type)) return;
    const title = notification.title || data.title || 'New WhatsApp message';
    const options = {
      body: notification.body || data.body || 'You received a new WhatsApp message.',
      icon: notification.icon || '/icons/wellwith-icon.svg',
      badge: notification.badge || '/icons/wellwith-icon.svg',
      tag: notification.tag || (data.conversationId ? 'whatsapp-' + data.conversationId : 'whatsapp-message'),
      renotify: Boolean(notification.renotify),
      data: { url: data.url || (data.conversationId ? APP_SHELL + '?whatsappConversation=' + encodeURIComponent(data.conversationId) : APP_SHELL) }
    };
    await self.registration.showNotification(title, options);
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || APP_SHELL, self.location.origin).toString();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of windows) {
      if ('navigate' in client) {
        await client.navigate(target);
        await client.focus();
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/__/') || /firestore|firebase|googleapis|identitytoolkit/i.test(url.hostname + url.pathname)) return;

  // Keep the standalone integration privacy document out of the cached SPA shell.
  if (request.mode === 'navigate' && url.pathname === new URL('integration-privacy-policy.html', APP_BASE).pathname) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        // A navigation must revalidate the HTML shell instead of reusing a stale
        // browser HTTP-cache entry. Keep Cache Storage only for offline fallback.
        const response = await fetch(request, { cache: 'no-store' });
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
