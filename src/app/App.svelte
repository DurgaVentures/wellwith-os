<script lang="ts">
  import AppShell from './AppShell.svelte';
  import CustomerPolicies from '../modules/customerStore/CustomerPolicies.svelte';
  import CustomerInstall from '../modules/customerStore/CustomerInstall.svelte';
  import QrRedirect from '../modules/customerStore/QrRedirect.svelte';
  import {resolvePortalRoute} from './portalRoute';

  // Staff stays the immediate default. Legal/install/QR views are small and
  // remain eager for existing public links. The full customer shop is loaded
  // ONLY for the legacy ?store=1 route; the dedicated store build has its own
  // eager entry, so shoppers do not inherit a new startup waterfall.
  const route=resolvePortalRoute(typeof window!=='undefined'?window.location.pathname:'',typeof window!=='undefined'?window.location.search:'',import.meta.env.MODE==='store');
  let storeRetry=$state(0);
</script>

<svelte:head>
  <title>{route.title}</title>
  <meta name="description" content={route.description} />
</svelte:head>

{#if route.view==='policy'}
  <CustomerPolicies initialPolicy={route.policy} />
{:else if route.view==='install'}
  <CustomerInstall />
{:else if route.view==='qr'}
  <QrRedirect id={route.qrId} />
{:else if route.view==='store'}
  {#key storeRetry}
    {#await import('../modules/customerStore/CustomerStore.svelte')}
      <section class="portal-loading" aria-busy="true"><strong>Opening WELLWITH Store…</strong></section>
    {:then {default: CustomerStore}}
      <CustomerStore />
    {:catch}
      <section class="portal-loading" role="alert"><strong>The store couldn’t load.</strong><p>Check your connection and try again.</p><button type="button" onclick={()=>storeRetry++}>Try again</button></section>
    {/await}
  {/key}
{:else}
  <AppShell />
{/if}

<style>
  .portal-loading{max-width:420px;margin:48px auto;padding:20px;text-align:center;color:#244b34}
  .portal-loading button{min-height:44px;padding:8px 16px;border:1px solid #315d45;border-radius:9px;background:#315d45;color:white;font-weight:700}
</style>
