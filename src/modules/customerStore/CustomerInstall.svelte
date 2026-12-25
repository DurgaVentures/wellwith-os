<script lang="ts">
  import { onMount } from 'svelte';

  type InstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }> };
  let deferredPrompt: InstallPromptEvent | null = $state(null);
  let platform: 'ios' | 'android' | 'other' = $state('other');
  let installed = $state(false);
  let busy = $state(false);
  let message = $state('');
  let campaign = $state('');
  let source = $state('exhibition');

  const storeUrl = () => {
    const url = new URL('/', window.location.origin);
    if (source) url.searchParams.set('source', source);
    if (campaign) url.searchParams.set('campaign', campaign);
    return url.toString();
  };

  onMount(() => {
    const params = new URLSearchParams(window.location.search);
    source = params.get('source') || 'exhibition';
    campaign = params.get('campaign') || '';
    const ua = navigator.userAgent;
    platform = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
      ? 'ios'
      : /Android/i.test(ua) ? 'android' : 'other';
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches
      || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    installed = isStandalone;
    const capture = (event: Event) => {
      event.preventDefault();
      deferredPrompt = event as InstallPromptEvent;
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
    if (!deferredPrompt) {
      message = platform === 'ios'
        ? 'On your iPhone, tap Share in Safari, then choose Add to Home Screen.'
        : 'Open your browser menu and choose Install app or Add to Home screen.';
      return;
    }
    busy = true;
    message = '';
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') message = 'Follow the prompt to finish installing WELLWITH.';
      else message = 'You can install WELLWITH whenever you are ready.';
      deferredPrompt = null;
    } catch {
      message = 'Use your browser menu and choose Install app to continue.';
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
    <div class="brand"><div class="brand-icon">W</div><span>WELLWITH</span></div>
    <section class="hero">
      <div class="eyebrow">YOUR WELLWITH STORE, ALWAYS WITH YOU</div>
      <h1>Good health.<br /><em>Just a tap away.</em></h1>
      <p>Install the WELLWITH app for a simpler way to shop, reorder and keep track of your purchases.</p>
      <div class="preview-card">
        <div class="preview-mark">W</div>
        <div class="preview-copy"><strong>WELLWITH</strong><span>Your personal customer store</span></div>
        <span class="app-tag">CUSTOMER APP</span>
      </div>
      {#if installed}
        <div class="status"><strong>You're all set!</strong><span>Open WELLWITH from your home screen.</span></div>
      {:else if platform === 'ios'}
        <div class="install-steps">
          <div class="step"><span>1</span><div><strong>Open this page in Safari</strong><small>If you scanned with another app, open the link in Safari.</small></div></div>
          <div class="step"><span>2</span><div><strong>Tap the Share button</strong><small>It is the square with an upward arrow.</small></div></div>
          <div class="step"><span>3</span><div><strong>Choose “Add to Home Screen”</strong><small>Tap Add. The WELLWITH icon will appear on your home screen.</small></div></div>
        </div>
        <button class="primary" onclick={installApp}>Show installation instructions</button>
      {:else}
        <button class="primary" onclick={installApp} disabled={busy}>{busy ? 'Opening install prompt…' : deferredPrompt ? 'Install WELLWITH' : 'How to install WELLWITH'}</button>
        <p class="hint">Your browser may show an installation confirmation.</p>
      {/if}
      {#if message}<div class="notice" role="status">{message}</div>{/if}
      <a class="continue" href={storeUrl()}>Continue to WELLWITH store <span>→</span></a>
    </section>
    <section class="benefits">
      <div><span>↻</span><strong>Easy reorders</strong><small>Find your previous purchases quickly.</small></div>
      <div><span>▤</span><strong>Purchase history</strong><small>Keep your orders in one place.</small></div>
      <div><span>♡</span><strong>Shop with ease</strong><small>Browse the WELLWITH customer store.</small></div>
    </section>
    <footer>WELLWITH · Your customer store</footer>
  </div>
</main>

<style>
  :global(*){box-sizing:border-box}
  :global(body){margin:0;background:#f5f1e7}
  .install-page{min-height:100vh;background:radial-gradient(ellipse at 50% 0%,#e6e9dc 0%,#f5f1e7 58%);color:#25311f;padding:28px 18px 34px;font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
  .install-wrap{width:min(100%,520px);margin:0 auto}
  .brand{display:flex;align-items:center;gap:10px;font-size:13px;font-weight:850;letter-spacing:.16em;color:#344326}
  .brand-icon,.preview-mark{display:grid;place-items:center;background:#344326;color:#f7f1df;font-family:Georgia,serif;font-weight:700}
  .brand-icon{width:36px;height:36px;border-radius:12px;font-size:22px}
  .hero{padding:58px 0 38px}
  .eyebrow{font-size:10px;font-weight:800;letter-spacing:.18em;color:#8b7545}
  h1{font-family:Georgia,"Times New Roman",serif;font-size:clamp(42px,10vw,62px);line-height:.99;letter-spacing:-.055em;font-weight:500;margin:17px 0}
  h1 em{color:#65784a;font-weight:500}
  .hero>p{font-size:15px;line-height:1.7;color:#68705f;max-width:390px;margin:0 0 28px}
  .preview-card{display:flex;align-items:center;gap:13px;background:#fffdf8;border:1px solid #e9e4d8;border-radius:18px;padding:15px;box-shadow:0 12px 32px #3443260c;margin-bottom:24px}
  .preview-mark{width:46px;height:46px;border-radius:14px;font-size:28px}
  .preview-copy{display:grid;gap:4px;flex:1}.preview-copy strong{font-size:14px;letter-spacing:.08em}.preview-copy span{font-size:11px;color:#858879}
  .app-tag{font-size:8px;font-weight:800;letter-spacing:.1em;color:#74815e;background:#edf0e7;border-radius:30px;padding:7px}
  .primary{width:100%;border:0;border-radius:14px;background:#344326;color:#fffdf5;padding:17px 20px;font-size:14px;font-weight:750;cursor:pointer;box-shadow:0 8px 18px #34432625}
  .primary:disabled{opacity:.7}
  .hint{text-align:center;color:#8b8d80;font-size:11px;margin:11px 0 0}
  .install-steps{display:grid;gap:13px;margin:24px 0}
  .step{display:flex;gap:12px;align-items:flex-start}.step>span{display:grid;place-items:center;flex:0 0 27px;height:27px;border-radius:50%;background:#e3e8d9;color:#435333;font-weight:800;font-size:12px}
  .step div{display:grid;gap:4px;padding-top:2px}.step strong{font-size:13px}.step small{font-size:11px;line-height:1.5;color:#7a7e70}
  .notice,.status{margin-top:14px;padding:13px 15px;border-radius:12px;background:#e9eddf;color:#435333;font-size:12px;line-height:1.5}
  .status{display:grid;gap:4px;margin:18px 0}.status strong{font-size:15px}.status span{color:#68745b}
  .continue{display:flex;justify-content:center;gap:8px;margin:21px 0 0;color:#526641;text-decoration:none;font-size:13px;font-weight:700}
  .benefits{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;border-top:1px solid #e3dfd2;padding-top:24px}
  .benefits>div{display:grid;align-content:start;gap:7px}.benefits span{font-size:20px;color:#78885e}.benefits strong{font-size:11px}.benefits small{font-size:10px;line-height:1.5;color:#828477}
  footer{text-align:center;color:#a0a08f;font-size:10px;letter-spacing:.08em;padding-top:34px}
  @media(max-width:360px){.app-tag{display:none}.hero{padding-top:42px}.benefits{gap:7px}}

  :global(body){background:#f5f8f4}
  .install-page{background:linear-gradient(130deg,#e4f2e6 0%,#f5f8f4 55%);color:#17342b;padding:clamp(14px,4vw,38px)}
  .install-wrap{width:min(100%,760px)}
  .brand{color:#17342b;font-size:15px;letter-spacing:1.1px}.brand-icon,.preview-mark{background:#17634b;color:white;font-family:inherit;font-weight:800}
  .brand-icon{width:44px;height:44px;border-radius:13px}
  .hero{margin:clamp(20px,4vw,42px) 0 20px;padding:clamp(19px,4vw,38px);background:white;border:1px solid #dce7df;border-radius:22px;box-shadow:0 8px 25px #183c2710}
  .eyebrow{color:#536f5b;letter-spacing:1.3px}
  h1{font:780 clamp(32px,6vw,54px)/1.06 Inter,ui-sans-serif,system-ui,sans-serif;letter-spacing:-1.6px;margin:12px 0 15px}h1 em{color:#17634b;font-weight:750}
  .hero>p{max-width:60ch;color:#53645c;font-size:15px;margin:0 0 20px}
  .preview-card{border-radius:14px;background:#f5f8f4;border-color:#dce7df;box-shadow:none}
  .preview-copy span{font-size:12px;color:#53645c}.app-tag{font-size:10px;color:#17634b;background:#e5f2ea}
  .primary{min-height:50px;border-radius:12px;background:#17634b;color:white;box-shadow:none;font-size:15px}
  .continue{min-height:44px;align-items:center;color:#17634b;font-size:14px}
  .step>span{background:#e5f2ea;color:#17634b}.step strong{font-size:14px}.step small,.hint,.status span{font-size:12px;color:#53645c}
  .benefits{padding:0;border:none;gap:12px}.benefits>div{background:white;border:1px solid #dce7df;border-radius:14px;padding:14px;min-width:0}
  .benefits span{color:#17634b}.benefits strong{color:#17342b;font-size:13px}.benefits small{font-size:12px;color:#53645c}
  .install-page button:focus-visible,.install-page a:focus-visible{outline:3px solid #307b60;outline-offset:3px}
  footer{font-size:12px;color:#53645c;padding-top:24px}
  @media(max-width:480px){.install-page{padding:12px}.hero{padding:20px 16px}.benefits{grid-template-columns:1fr;gap:8px}.benefits>div{display:grid;grid-template-columns:28px 1fr;column-gap:10px}.benefits>div span{grid-row:1/3}.benefits>div small{grid-column:2}.app-tag{display:none}.preview-copy{min-width:0}}
</style>
