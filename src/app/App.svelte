<script lang="ts">
  import AppShell from './AppShell.svelte';
  import CustomerStore from '../modules/customerStore/CustomerStore.svelte';

  // Dedicated Firebase Hosting builds select their portal at build time.
  // Keep the legacy query-string switch for the existing GitHub Pages URL.
  const isCustomerStore = import.meta.env.MODE === 'store'
    || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('store') === '1');
</script>

<svelte:head>
  <title>{isCustomerStore ? 'WELLWITH · Customer Store' : 'WELLWITH OS · New Build'}</title>
  <meta name="description" content={isCustomerStore ? 'WELLWITH customer reorder store' : 'WELLWITH OS business workspace'} />
</svelte:head>

{#if isCustomerStore}
  <CustomerStore />
{:else}
  <AppShell />
{/if}
