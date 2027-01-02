<script lang="ts">
 type WorkspaceTab='call_now'|'leads'|'followups'|'post_sale'|'telecaller'|'team'|'manager'|'reports';
 type Props={activeTab:WorkspaceTab;dueCount:number;allCount:number;countIsRaw:boolean;convertedCount:number;unassignedCount:number;showTelecaller:boolean;showManagement:boolean;onSelect:(tab:WorkspaceTab)=>void};
 let {activeTab,dueCount,allCount,countIsRaw,convertedCount,unassignedCount,showTelecaller,showManagement,onSelect}:Props=$props();
 let toolsOpen=$state(false);
 function select(tab:WorkspaceTab){toolsOpen=false;onSelect(tab);}
</script>
<nav class="crm-workspace-nav" aria-label="CRM workspace">
 <div class="primary-nav" role="group" aria-label="Workspace views">
  <button type="button" class:active={activeTab==='call_now'} aria-pressed={activeTab==='call_now'} onclick={()=>select('call_now')}><span class="tab-label">Call Now</span> <span class="count">{dueCount}</span></button>
  <button type="button" class:active={activeTab==='leads'} aria-pressed={activeTab==='leads'} onclick={()=>select('leads')}><span class="tab-label">All Leads</span> <span class="count" title={countIsRaw?'CRM records, including any legacy post-sale entries':'Exact visible lead records'}>{allCount}</span></button>
  <button type="button" class:active={activeTab==='post_sale'} aria-pressed={activeTab==='post_sale'} aria-label={'Converted / Post-sale '+convertedCount} onclick={()=>select('post_sale')}><span class="tab-label">Converted</span> <span class="count" title="Recorded converted lead status, not a sale count">{convertedCount}</span></button>
  <button type="button" class:active={!['call_now','leads','post_sale'].includes(activeTab)} aria-expanded={toolsOpen} onclick={()=>toolsOpen=!toolsOpen}><span class="tab-label">Tools</span> <span aria-hidden="true" class="tools-chevron">⌄</span></button>
 </div>
 {#if toolsOpen}<div class="secondary-nav" role="group" aria-label="CRM tools">
  <button onclick={()=>select('followups')}>Follow-ups</button>{#if showTelecaller}<button onclick={()=>select('telecaller')}>My Workbench</button>{/if}
  {#if showManagement}<button onclick={()=>select('team')}>Team & Assignment {#if unassignedCount}<span class="count">{unassignedCount}</span>{/if}</button><button onclick={()=>select('manager')}>Manager Centre</button><button onclick={()=>select('reports')}>Reports &amp; Quality</button>{/if}
 </div>{/if}
</nav>
<style>
 .crm-workspace-nav{display:grid;gap:5px;min-width:0;max-width:100%;padding:4px;margin:5px 0 7px;background:#f2f7f3;border:1px solid #d7e4da;border-radius:10px}
 .primary-nav{display:grid;grid-template-columns:repeat(4,minmax(44px,1fr));gap:3px;min-width:0}
 .secondary-nav{display:flex;flex-wrap:wrap;gap:4px;min-width:0;border-top:1px solid #d7e4da;padding-top:5px}
 button{min-width:0;min-height:44px;display:inline-flex;align-items:center;justify-content:center;gap:5px;border:1px solid transparent;background:transparent;color:#315d45;border-radius:8px;padding:5px 7px;font:inherit;font-size:12px;font-weight:750;line-height:1.15;cursor:pointer}
 .primary-nav>button{min-width:44px;min-height:46px;box-sizing:border-box}
 .primary-nav button.active{background:#315d45;color:#fff;border-color:#315d45}
 .tab-label{white-space:nowrap;min-width:0}
 .count{font-size:10px;font-weight:800;border-radius:7px;padding:2px 5px;background:#e5efe7;color:#315d45;white-space:nowrap;font-variant-numeric:tabular-nums}
 .primary-nav button.active .count{background:#eef7ef;color:#315d45}
 .secondary-nav button{background:#fff;border-color:#d7e4da;overflow-wrap:normal;white-space:normal}
 button:focus-visible{outline:2px solid #397b55;outline-offset:1px}
 @media(max-width:520px){.primary-nav button{flex-direction:column;gap:2px;padding:3px 1px;font-size:clamp(9px,2.65vw,11px)}.count{font-size:10px;line-height:1;padding:2px 4px}.primary-nav .tools-chevron{line-height:1}.secondary-nav button{flex:1 1 120px}}
</style>
