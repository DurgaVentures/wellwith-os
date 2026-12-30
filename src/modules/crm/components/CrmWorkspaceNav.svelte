<script lang="ts">
 type WorkspaceTab='call_now'|'leads'|'followups'|'post_sale'|'telecaller'|'team'|'manager'|'reports';
 type Props={activeTab:WorkspaceTab;dueCount:number;allCount:number;countIsRaw:boolean;convertedCount:number;unassignedCount:number;showTelecaller:boolean;showManagement:boolean;onSelect:(tab:WorkspaceTab)=>void};
 let {activeTab,dueCount,allCount,countIsRaw,convertedCount,unassignedCount,showTelecaller,showManagement,onSelect}:Props=$props();
 let toolsOpen=$state(false);
 function select(tab:WorkspaceTab){toolsOpen=false;onSelect(tab);}
</script>
<nav class="crm-workspace-nav" aria-label="CRM workspace">
 <div class="primary-nav" role="group" aria-label="Workspace views">
  <button type="button" class:active={activeTab==='call_now'} aria-pressed={activeTab==='call_now'} onclick={()=>select('call_now')}>Call Now <span class="count">{dueCount}</span></button>
  <button type="button" class:active={activeTab==='leads'} aria-pressed={activeTab==='leads'} onclick={()=>select('leads')}>All Leads <span class="count" title={countIsRaw?'CRM records, including any legacy post-sale entries':'Exact visible lead records'}>{allCount}</span></button>
  <button type="button" class:active={activeTab==='post_sale'} aria-pressed={activeTab==='post_sale'} onclick={()=>select('post_sale')}>Converted / Post-sale <span class="count" title="Recorded converted lead status, not a sale count">{convertedCount}</span></button>
  <button type="button" class:active={!['call_now','leads','post_sale'].includes(activeTab)} aria-expanded={toolsOpen} onclick={()=>toolsOpen=!toolsOpen}>Tools <span aria-hidden="true">⌄</span></button>
 </div>
 {#if toolsOpen}<div class="secondary-nav" role="group" aria-label="CRM tools">
  <button onclick={()=>select('followups')}>Follow-ups</button>{#if showTelecaller}<button onclick={()=>select('telecaller')}>My Workbench</button>{/if}
  {#if showManagement}<button onclick={()=>select('team')}>Team & Assignment {#if unassignedCount}<span class="count">{unassignedCount}</span>{/if}</button><button onclick={()=>select('manager')}>Manager Centre</button><button onclick={()=>select('reports')}>Reports &amp; Quality</button>{/if}
 </div>{/if}
</nav>
<style>
 .crm-workspace-nav{display:grid;gap:5px;min-width:0;max-width:100%;padding:5px;margin:7px 0 10px;background:#fafaf9;border:1px solid #fed7aa;border-radius:10px}.primary-nav,.secondary-nav{display:flex;flex-wrap:wrap;gap:4px;min-width:0}button{min-height:44px;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid #eaded2;background:#fff;color:#292524;border-radius:8px;padding:5px 9px;font:inherit;font-size:12px;font-weight:700;cursor:pointer;overflow-wrap:anywhere}.primary-nav button{flex:1 1 110px}.primary-nav button.active{background:#292524;color:#fff;border-color:#292524}.count{font-size:10px;font-weight:800;border-radius:9px;padding:2px 5px;background:#fff7ed;color:#c2410c;white-space:nowrap}.secondary-nav{border-top:1px solid #fed7aa;padding-top:5px}@media(max-width:520px){.primary-nav button{flex:1 1 75px;font-size:11px;padding:4px}.secondary-nav button{flex:1 1 auto}}
</style>