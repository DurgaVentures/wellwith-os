<script lang="ts">
 import {crmStatusLabels,type CrmStatus} from '../crmStatusLabels';
 let {status=null,checking=false}:{status?:CrmStatus|null;checking?:boolean}=$props();
</script>
<span class="verified-status" class:won={status==='won'} class:lost={status==='lost'} class:fresh={status==='fresh'} class:interested={status==='interested'} class:missed={status?.startsWith('no_answer')||status==='busy'} title="Verified lead status from recorded call, disposition and order evidence" aria-label={'Lead status: '+(status?crmStatusLabels[status]:checking?'Checking':'Not checked')}>{status?crmStatusLabels[status]:checking?'Checking…':'Not checked'}</span>
<style>
 .verified-status{display:inline-flex;max-width:100%;font-size:11px;font-weight:700;line-height:1.2;padding:4px 7px;border-radius:999px;background:#f5f5f4;border:1px solid #d6d3d1;color:#57534e;overflow-wrap:anywhere;white-space:normal}.won,.interested{background:#ecfdf5;border-color:#a7f3d0;color:#166534}.lost{background:#fef2f2;border-color:#fecaca;color:#b91c1c}.fresh{background:#eff6ff;border-color:#bfdbfe;color:#1d4ed8}.missed{background:#fff7ed;border-color:#fed7aa;color:#9a3412}
</style>
