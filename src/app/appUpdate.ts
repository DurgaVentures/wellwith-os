// Check only the public staff-app shell, never customer data. Keep in-flight
// billing and chat drafts intact: a new version is offered, not forced.
export function releaseEntry(doc: Pick<Document, 'querySelectorAll'>, base: URL): URL | null {
  for (const script of Array.from(doc.querySelectorAll('script[type="module"][src]'))) {
    const src = script.getAttribute('src');
    if (!src) continue;
    try {
      const url = new URL(src, base);
      if (url.origin === base.origin && /\/assets\/index-[A-Za-z0-9_-]+\.js$/.test(url.pathname)) return url;
    } catch { /* not a production entry */ }
  }
  return null;
}
export function startStaffReleaseMonitor() {
  const current = releaseEntry(document, new URL(window.location.href));
  if (!current || window.location.protocol !== 'https:') return;
  const appBase = new URL('../', current);
  let checking = false;
  let dismissed = '';
  let banner: HTMLElement | null = null;
  let offered = '';
  function offer(version: string) {
    if (version === dismissed || version === offered) return;
    banner?.remove();
    offered = version;
    banner = document.createElement('aside');
    banner.setAttribute('role', 'status');
    banner.setAttribute('aria-label', 'WELLWITH update available');
    banner.style.cssText = 'position:fixed;top:max(12px,env(safe-area-inset-top));right:12px;left:auto;width:min(340px,calc(100vw - 24px));box-sizing:border-box;z-index:2147483000;background:#203c2a;color:white;border-radius:12px;padding:12px;box-shadow:0 6px 20px #0003;font:14px system-ui;display:grid;gap:9px';
    const text = document.createElement('span');
    text.textContent = 'A new WELLWITH version is ready. Save any unfinished work before updating.';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;justify-content:flex-end';
    const later = document.createElement('button');
    later.type = 'button'; later.textContent = 'Later';
    later.style.cssText = 'padding:8px 12px;color:white;background:transparent;border:1px solid #fff8;border-radius:7px;font:inherit;cursor:pointer';
    later.onclick = () => { dismissed = version; banner?.remove(); banner = null; };
    const update = document.createElement('button');
    update.type = 'button'; update.textContent = 'Update app';
    update.style.cssText = 'padding:8px 12px;color:#203c2a;background:white;border:0;border-radius:7px;font:inherit;font-weight:700;cursor:pointer';
    update.onclick = () => {
      const target = new URL(window.location.href);
      target.searchParams.set('wwUpdate', String(Date.now()));
      window.location.replace(target);
    };
    actions.append(later, update);banner.append(text,actions);document.body.append(banner);
  }
  async function check() {
    if (checking || document.hidden || !navigator.onLine) return;
    checking = true;
    try {
      const url = new URL(appBase);
      url.searchParams.set('wwReleaseCheck', String(Date.now()));
      const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
      if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return;
      const remote = releaseEntry(new DOMParser().parseFromString(await response.text(), 'text/html'), appBase);
      if (remote && remote.pathname !== current!.pathname) offer(remote.pathname);
    } catch { /* Offline or transient network error; do not disturb ongoing work. */ }
    finally { checking = false; }
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void check(); });
  window.addEventListener('online', () => void check());
  window.setInterval(() => void check(), 120_000);
  void check();
}
