import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

export default defineConfig({
  plugins: [svelte()],
  base: './',
  // Used by the service worker to precache the app shell and the lazy POS
  // module (including its static dependencies) for exhibition connectivity loss.
  build: {
    manifest: true
  }
});
