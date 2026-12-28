import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig(({mode})=>({
  plugins: [svelte(), ...(mode === 'store' ? [{
    name: 'store-pwa-branding',
    transformIndexHtml(html: string) {
      return html
        .replace('href="./manifest.webmanifest"', 'href="./manifest-store-v1.webmanifest"')
        .replace('rel="icon" type="image/svg+xml" href="./icons/wellwith-icon.svg"', 'rel="icon" type="image/svg+xml" href="./icons/wellwith-store-mark-v1.svg"')
        .replace('rel="apple-touch-icon" href="./icons/wellwith-icon.svg"', 'rel="apple-touch-icon" sizes="180x180" href="./icons/wellwith-store-180-v1.png"');
    }
  }] : [])],
  base: './',
  // Keep the real staff App import resolvable when fixtures intentionally
  // bypass Vite config; only the dedicated store build swaps its entry.
  resolve: {
    alias: mode === 'store' ? {'./app/App.svelte': fileURLToPath(new URL('./src/app/StoreApp.svelte', import.meta.url))} : {}
  },
  // Used by the service worker to precache the app shell and the lazy POS
  // module (including its static dependencies) for exhibition connectivity loss.
  build: {
    manifest: true
  }
}));
