<script lang="ts">
  import CustomerStore from '../modules/customerStore/CustomerStore.svelte';
  import CustomerPolicies from '../modules/customerStore/CustomerPolicies.svelte';
  import CustomerInstall from '../modules/customerStore/CustomerInstall.svelte';
  import QrRedirect from '../modules/customerStore/QrRedirect.svelte';
  import {resolvePortalRoute} from './portalRoute';

  // Vite selects this entry only for the dedicated customer store build.
  // It never imports the internal staff shell or its dynamic route graph.
  const route=resolvePortalRoute(typeof window!=='undefined'?window.location.pathname:'',typeof window!=='undefined'?window.location.search:'',true);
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
{:else}
  <CustomerStore />
{/if}
