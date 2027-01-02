<!-- Compatibility component only; the registered route uses SalesRegister directly. -->
<script lang="ts">
 import SalesRegister from './SalesRegister.svelte';
 let {showTotals=true}:{showTotals?:boolean}=$props();
</script>
<SalesRegister safeMode={true} safeTotalsEnabled={showTotals}/>
