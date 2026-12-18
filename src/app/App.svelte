<script lang="ts">
  import AppShell from './AppShell.svelte';
  import CustomerStore from '../modules/customerStore/CustomerStore.svelte';
  import CustomerPolicies from '../modules/customerStore/CustomerPolicies.svelte';

  // Legal pages are public and must be reachable before customer authentication.
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const requestedPolicy = params?.get('policy') ?? '';
  const isCustomerPolicy = ['privacy', 'shipping', 'returns', 'terms'].includes(requestedPolicy);
  // Dedicated Firebase Hosting builds select their portal at build time.
  // Keep the legacy query-string switch for the existing GitHub Pages URL.
  const isCustomerStore = import.meta.env.MODE === 'store'
    || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('store') === '1');
</script>

<svelte:head>
  <title>{isCustomerPolicy ? 'WELLWITH · Policies' : isCustomerStore ? 'WELLWITH · Customer Store' : 'WELLWITH OS · New Build'}</title>
  <meta name="description" content={isCustomerPolicy ? 'WELLWITH customer policies and terms' : isCustomerStore ? 'WELLWITH customer reorder store' : 'WELLWITH OS business workspace'} />
</svelte:head>

{#if isCustomerPolicy}
  <CustomerPolicies initialPolicy={requestedPolicy as 'privacy' | 'shipping' | 'returns' | 'terms'} />
{:else if isCustomerStore}
  <CustomerStore />
{:else}
  <AppShell />
{/if}
