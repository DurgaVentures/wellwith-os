<script lang="ts">
  import AppShell from './AppShell.svelte';
  import CustomerStore from '../modules/customerStore/CustomerStore.svelte';
  import CustomerPolicies from '../modules/customerStore/CustomerPolicies.svelte';
  import CustomerInstall from '../modules/customerStore/CustomerInstall.svelte';
  import QrRedirect from '../modules/customerStore/QrRedirect.svelte';

  // Legal pages and the PWA installation guide are public before authentication.
  const pathname = typeof window !== 'undefined' ? window.location.pathname.replace(/\/$/, '') : '';
  const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const requestedPolicy = params?.get('policy') ?? '';
  // Expose the existing privacy policy at a stable public URL for Meta app review.
  const isDirectPrivacyPolicy = pathname === '/privacy-policy' || pathname === '/privacy-policy.html';
  const isCustomerPolicy = isDirectPrivacyPolicy || ['privacy', 'shipping', 'returns', 'terms'].includes(requestedPolicy);
  const isInstallPage = pathname === '/install' || params?.get('install') === '1';
  const isQrPage = params?.has('qr') === true;
  // Dedicated Firebase Hosting builds select their portal at build time.
  // Keep the legacy query-string switch for the existing GitHub Pages URL.
  const isCustomerStore = import.meta.env.MODE === 'store'
    || (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('store') === '1');
</script>

<svelte:head>
  <title>{isCustomerPolicy ? 'WELLWITH · Policies' : isInstallPage ? 'WELLWITH · Install' : isCustomerStore ? 'WELLWITH · Customer Store' : 'WELLWITH OS · New Build'}</title>
  <meta name="description" content={isCustomerPolicy ? 'WELLWITH customer policies and terms' : isInstallPage ? 'Install the WELLWITH customer app' : isCustomerStore ? 'WELLWITH customer reorder store' : 'WELLWITH OS business workspace'} />
</svelte:head>

{#if isCustomerPolicy}
  <CustomerPolicies initialPolicy={(isDirectPrivacyPolicy ? 'privacy' : requestedPolicy || 'privacy') as 'privacy' | 'shipping' | 'returns' | 'terms'} />
{:else if isInstallPage && isCustomerStore}
  <CustomerInstall />
{:else if isCustomerStore && isQrPage}
  <QrRedirect id={params?.get('qr') ?? ''} />
{:else if isCustomerStore}
  <CustomerStore />
{:else}
  <AppShell />
{/if}
