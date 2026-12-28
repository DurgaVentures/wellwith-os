import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig(({mode})=>({
  plugins: [svelte()],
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
