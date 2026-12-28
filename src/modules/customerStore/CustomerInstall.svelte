<script lang="ts">
  import { onMount } from 'svelte';

  type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }> };
  let deferredPrompt: InstallPromptEvent | null = $state(null);
  let platform: 'ios' | 'android' | 'other' = $state('other');
  let installed = $state(false);
  let ready = $state(false);
  let busy = $state(false);
  let message = $state('');

  // Keep the same origin, portal and campaign/deep-link parameters. Only the
  // installer route is consumed. The established /install path still works.
  const shopUrl = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('install');
    if (url.pathname.replace(/\/$/, '') === '/install') {
      url.pathname = '/';
      if (!url.searchParams.has('source')) url.searchParams.set('source', 'exhibition');
    }
    return url.toString();
  };
  const appIcon = () => new URL('icons/wellwith-icon.svg', shopUrl()).toString();
  function continueToShop(event: MouseEvent) {
    event.preventDefault();
    window.location.replace(shopUrl());
  }

  onMount(() => {
    const ua = navigator.userAgent;
    platform = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      ? 'ios' : /Android/i.test(ua) ? 'android' : 'other';
    installed = window.matchMedia('(display-mode: standalone)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    ready = true;
    const capture = (event: Event) => {
      event.preventDefault();
      if (!installed && platform !== 'ios') deferredPrompt = event as InstallPromptEvent;
    };
    const installedHandler = () => {
      installed = true;
      deferredPrompt = null;
      message = 'WELLWITH has been added to your home screen.';
    };
    window.addEventListener('beforeinstallprompt', capture);
    window.addEventListener('appinstalled', installedHandler);
    return () => {
      window.removeEventListener('beforeinstallprompt', capture);
      window.removeEventListener('appinstalled', installedHandler);
    };
  });

  async function installApp() {
    if (busy || !ready || installed || !deferredPrompt || platform === 'ios') return;
    // The browser's actual install prompt runs only inside this explicit tap.
    const prompt = deferredPrompt;
    deferredPrompt = null;
    busy = true;
    message = '';
    try {
      await prompt.prompt();
      const choice = await prompt.userChoice;
      if (!installed) message = choice.outcome === 'accepted'
        ? 'Installation requested. Complete the confirmation on your device.'
        : 'Installation skipped. You can still shop or install later.';
    } catch {
      if (!installed) message = 'The install prompt was unavailable. Follow the browser steps below.';
    } finally {
      busy = false;
    }
  }
</script>

<svelte:head>
  <title>Install WELLWITH | Your customer store</title>
  <meta name="description" content="Install the WELLWITH customer app to reorder your favourite products and access your purchase history." />
  <meta name="theme-color" content="#17634b" />
</svelte:head>

<main class="install-page">
  <div class="install-wrap">
    <div class="brand"><img src={appIcon()} alt="" width="44" height="44"/><span>WELLWITH</span></div>
    <section class="hero" aria-label="Install the WELLWITH customer app">
      <p class="eyebrow">YOUR STORE. ONE TAP AWAY.</p>
      <h1>Get the WELLWITH app</h1>
      <p class="intro">Shop with your personal prices, reorder favourites and find your purchases directly from your home screen.</p>
      <div class="app-preview"><img src={appIcon()} alt="" width="54" height="54"/><div><strong>Wellwith Store</strong><small>Customer app · Free to install</small></div><span class="app-tag">APP</span></div>
      {#if !ready}
        <p role="status" class="notice">Checking installation options…</p>
      {:else if installed}
        <div class="status" role="status"><strong>Already installed</strong><span>Open WELLWITH from your home screen, or continue shopping now.</span></div>
      {:else if platform === 'ios'}
        <h2>Install on your iPhone or iPad</h2>
        <ol class="steps"><li>Open this link in <strong>Safari</strong>.</li><li>Tap <strong>Share</strong> (square with up arrow), then <strong>Add to Home Screen</strong>.</li><li>Tap <strong>Add</strong> to place WELLWITH on your home screen.</li></ol>
      {:else if deferredPrompt || busy}
        <button class="primary" onclick={installApp} disabled={busy}>{busy ? 'Opening install prompt…' : 'Install WELLWITH'}</button>
        <p class="hint">Your browser will ask you to confirm.</p>
      {:else}
        <h2>{platform === 'android' ? 'Install on your Android phone' : 'Install from your browser'}</h2>
        <ol class="steps"><li>Open this page in a compatible browser, such as Chrome.</li><li>Open the browser menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>, if available.</li><li>Confirm installation. If no option appears, you can shop in your browser.</li></ol>
      {/if}
      {#if message && !installed}<p class="notice" role="status">{message}</p>{/if}
      <a class="continue" class:primary={installed} href={shopUrl()} onclick={continueToShop}>Continue to WELLWITH store <span aria-hidden="true">→</span></a>
      {#if !installed}<p class="hint">Installation is optional. You can shop without installing.</p>{/if}
    </section>
    <div class="benefits" aria-label="App benefits"><span>↻ Easy reorders</span><span>▤ Purchase history</span><span>♡ Shop with ease</span></div>
  </div>
</main>

<style>
  .install-page{min-height:100dvh;background:linear-gradient(150deg,#e4f2e6,#f5f8f4 55%);color:#17342b;padding:clamp(12px,4vw,36px);font-family:Inter,ui-sans-serif,system-ui,sans-serif}
  .install-wrap{width:min(100%,600px);margin:0 auto}
  .brand{display:flex;align-items:center;gap:10px;font-size:14px;font-weight:850;letter-spacing:1.2px}
  .brand img{border-radius:12px;flex-shrink:0}
  .hero{margin:clamp(12px,3vw,24px) 0 14px;padding:clamp(15px,4vw,28px);background:#fff;border:1px solid #dce7df;border-radius:18px;box-shadow:0 8px 24px #183c2710;min-width:0}
  .eyebrow{font-size:10px;letter-spacing:1.1px;font-weight:750;color:#536f5b;margin:0 0 6px}
  h1{font:800 clamp(27px,5vw,39px)/1.12 Inter,system-ui,sans-serif;letter-spacing:-.8px;margin:0 0 9px;overflow-wrap:anywhere}
  h2{font:750 15px/1.3 Inter,system-ui,sans-serif;margin:10px 0 6px}
  .intro{font-size:13px;line-height:1.5;color:#53645c;margin:0 0 14px}
  .app-preview{display:flex;align-items:center;gap:10px;padding:10px;background:#f5f8f4;border:1px solid #dce7df;border-radius:12px;margin-bottom:14px;min-width:0}
  .app-preview img{border-radius:12px;flex-shrink:0}
  .app-preview div{min-width:0;flex:1;display:grid;gap:3px}
  .app-preview strong{font-size:14px}.app-preview small{font-size:11px;color:#53645c;overflow-wrap:anywhere}
  .app-tag{font-size:9px;font-weight:750;color:#17634b;background:#e5f2ea;padding:5px 8px;border-radius:8px;flex:0 0 auto}
  .primary,.continue{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:48px;border:1px solid #17634b;border-radius:11px;font-size:14px;font-weight:760;text-decoration:none;text-align:center;padding:10px 12px;cursor:pointer;background:#17634b;color:#fff}
  .primary:disabled{opacity:.65;cursor:wait}
  .continue:not(.primary){background:#fff;color:#17634b;margin-top:12px}
  .steps{margin:5px 0 8px;padding-left:22px;color:#53645c;font-size:13px;line-height:1.4;display:grid;gap:7px}
  .steps strong{color:#17342b}
  .hint{font-size:11px;line-height:1.4;color:#65746a;text-align:center;margin:7px 0 0}
  .notice,.status{padding:10px 12px;background:#e9f4ed;border-radius:10px;color:#315d45;line-height:1.4;font-size:12px;margin:8px 0}
  .status{display:grid;gap:4px}.status strong{font-size:14px}
  .benefits{display:flex;flex-wrap:wrap;justify-content:center;gap:7px;color:#53645c;font-size:11px;font-weight:650}
  .benefits span{background:#fff;border:1px solid #dce7df;border-radius:30px;padding:6px 9px}
  .install-page button:focus-visible,.install-page a:focus-visible{outline:3px solid #307b60;outline-offset:3px}
  @media(max-width:360px){.app-tag{display:none}.brand img{width:40px;height:40px}.hero{padding:14px}}
</style>
