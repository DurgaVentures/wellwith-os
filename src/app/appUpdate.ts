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
    if (version === dismissed || (version === offered && banner?.isConnected)) return;
    // The staff shell owns a reserved, in-flow slot. If it is temporarily
    // unmounted, keep the version eligible for the next check; never overlay
    // another portal or set an offered marker without a visible destination.
    const slot = document.getElementById('staff-release-update-slot');
    if (!slot) return;
    banner?.remove();
    offered = version;
    banner = document.createElement('aside');
    banner.className = 'staff-release-banner';
    banner.setAttribute('aria-label', 'WELLWITH update available');
    const icon = document.createElement('span');
    icon.className = 'staff-release-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '↻';
    const text = document.createElement('div');
    text.className = 'staff-release-copy';
    text.setAttribute('role', 'status');
    const title = document.createElement('strong');
    title.textContent = 'Update available';
    const warning = document.createElement('span');
    warning.textContent = 'Save unfinished work before updating.';
    text.append(title, warning);
    const actions = document.createElement('div');
    actions.className = 'staff-release-actions';
    const later = document.createElement('button');
    later.type = 'button'; later.textContent = 'Later';
    later.className = 'staff-release-later';
    later.onclick = () => { dismissed = version; banner?.remove(); banner = null; };
    const update = document.createElement('button');
    update.type = 'button'; update.textContent = 'Update app';
    update.className = 'staff-release-update';
    update.onclick = () => {
      const target = new URL(window.location.href);
      target.searchParams.set('wwUpdate', String(Date.now()));
      window.location.replace(target);
    };
    actions.append(later, update);banner.append(icon,text,actions);slot.append(banner);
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
