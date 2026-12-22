import { mount } from 'svelte';
import App from './app/App.svelte';
import './styles/global.css';
import './styles/mobile-foundation.css';
import './styles/crm-design-system.css';

// Register a same-origin service worker using the current GitHub Pages path.
// This keeps the app installable when hosted under /wellwith-os/ as well as at /.
if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  const appBase = new URL('.', window.location.href);
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(new URL('sw.js', appBase), {
      scope: appBase.pathname
    }).catch(error => {
      console.warn('WELLWITH OS offline/install support could not be enabled:', error);
    });
  }, { once: true });
}

const app = mount(App, {
  target: document.getElementById('app')!
});

export default app;
