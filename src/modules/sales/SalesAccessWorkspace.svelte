<!-- Compatibility component only. No secondary Sales Register or extra tabs. -->
<script lang="ts">
 import SalesRegister from './SalesRegister.svelte';
 let {operationalAllowed,generalAllowed,totalsAllowed,onEditInvoiceInPos}:{operationalAllowed:boolean;generalAllowed:boolean;totalsAllowed:boolean;onEditInvoiceInPos?:(sale:Record<string,any>)=>void}=$props();
</script>
{#if operationalAllowed||generalAllowed}
 <SalesRegister safeMode={!operationalAllowed} safeTotalsEnabled={totalsAllowed} {onEditInvoiceInPos}/>
{:else}<p role="status">Sales Register access is unavailable.</p>{/if}
