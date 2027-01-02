<script lang="ts">
 import GeneralSalesRegister from './GeneralSalesRegister.svelte';
 let {operationalAllowed,generalAllowed,totalsAllowed,onEditInvoiceInPos}:{operationalAllowed:boolean;generalAllowed:boolean;totalsAllowed:boolean;onEditInvoiceInPos?:(sale:Record<string,any>)=>void}=$props();
 // Preserve the original register entry/default and all existing operations for
 // authorized roles. Safe read access is not a second business module.
 let selected=$state<'operational'|'general'>('operational');
 const view=$derived(selected==='operational'&&operationalAllowed?'operational':selected==='general'&&generalAllowed?'general':operationalAllowed?'operational':generalAllowed?'general':null);
</script>
{#if operationalAllowed&&generalAllowed}
 <nav class="sales-views" aria-label="Sales Register views"><button class:active={view==='operational'} onclick={()=>selected='operational'}>Operational invoices</button><button class:active={view==='general'} onclick={()=>selected='general'}>General sales</button></nav>
{/if}
{#if view==='operational'}
 {#await import('./SalesRegister.svelte')}<p role="status">Loading operational invoices…</p>{:then loaded}<loaded.default {onEditInvoiceInPos}/>{:catch}<p role="alert">Operational invoices could not load. Reopen Sales Register to retry.</p>{/await}
{:else if view==='general'}<GeneralSalesRegister showTotals={totalsAllowed}/>
{:else}<p role="status">General Sales Register access is unavailable.</p>{/if}
<style>.sales-views{display:flex;gap:7px;padding:0 0 10px;overflow:auto}.sales-views button{padding:8px 13px;border:1px solid #e7e5e4;border-radius:8px;background:white;color:#57534e;font-weight:600;white-space:nowrap}.sales-views button.active{background:#fff7ed;color:#9a3412;border-color:#fed7aa}</style>
