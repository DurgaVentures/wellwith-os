<script lang="ts">
  import AppShell from './AppShell.svelte';
  import CustomerStore from '../modules/customerStore/CustomerStore.svelte';
  const isCustomerStore = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('store') === '1';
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