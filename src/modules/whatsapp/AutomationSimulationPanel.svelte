<script lang="ts">
 import {simulateAuthoringGraph,type SyntheticSample,type SyntheticTrace} from '../../../functions/src/whatsapp/automationAuthoringSimulation';
 import {CHECKOUT_QUOTE_KIND,CHECKOUT_QUOTE_PORTS} from '../../../functions/src/whatsapp/automationCheckoutModel';
 import {ADDRESS_FLOW_KIND,ADDRESS_FORM_PORT} from '../../../functions/src/whatsapp/automationAddressFormModel';
 import {interactivePorts} from '../../../functions/src/whatsapp/automationInteractiveModel';
 import type {WorkflowGraph} from '../../../functions/src/whatsapp/automationWorkflowModel';
 import {ORDER_LIFECYCLE_STAGES,isAllOrderStages,type OrderLifecycleStage} from '../../../functions/src/whatsapp/orderLifecycleCanvasModel';
 let {graph,onResult}:{graph:WorkflowGraph;onResult:(rows:SyntheticTrace[],issues:string[],durationMs:number)=>void}=$props();
 let orderStage=$state<OrderLifecycleStage>('delivered');
 let windowOpen=$state(true),leadStage=$state<SyntheticSample['leadStage']>('new'),tags=$state(''),orderTotalPaise=$state(74900),replies=$state<Record<string,string>>({});
 function run(){const started=performance.now(),result=simulateAuthoringGraph(graph,{windowOpen,leadStage,leadTags:tags.split(',').map(v=>v.trim()).filter(Boolean).slice(0,20),orderTotalPaise,orderStage,replies:{...replies}});onResult(result.trace,result.issues,performance.now()-started);}
</script>
<section aria-label="Synthetic Test Run" class="simulation">
 <strong>Test with sample data</strong><small>Nothing is sent. No customer records, orders or payments are changed.</small>
 <label><input type="checkbox" bind:checked={windowOpen}/> Sample WhatsApp 24-hour window open</label>
 <label>Sample lead stage<select aria-label="Sample lead stage" bind:value={leadStage}><option value="new">Fresh</option><option value="contacted">Contacted</option><option value="follow_up">Follow-up</option><option value="converted">Won</option><option value="lost">Lost</option></select></label>
 <label>Sample tags<input bind:value={tags} placeholder="vip, reorder" maxlength="200"/></label>
 {#if graph.nodes.some(isAllOrderStages)}<label>Sample order stage<select bind:value={orderStage}>{#each ORDER_LIFECYCLE_STAGES as stage}<option value={stage.id}>{stage.label}</option>{/each}</select></label>{/if}
 <label>Sample order amount (paise)<input type="number" min="0" max="1000000000" step="1" bind:value={orderTotalPaise}/></label>
 {#each graph.nodes.filter(n=>['whatsapp.interactive',ADDRESS_FLOW_KIND,CHECKOUT_QUOTE_KIND].includes(n.data.kind)) as n(n.id)}
  <label>Sample response to {n.id}<select aria-label={'Sample response to '+n.id} value={replies[n.id]??''} onchange={e=>replies={...replies,[n.id]:e.currentTarget.value}}><option value="">Wait for reply</option>{#if n.data.kind===ADDRESS_FLOW_KIND}<option value={ADDRESS_FORM_PORT}>Submit sample address</option>{:else if n.data.kind===CHECKOUT_QUOTE_KIND}{#each CHECKOUT_QUOTE_PORTS as p}<option value={p}>{p==='button:confirm_order'?'Confirm Order':p==='button:edit_address'?'Edit Address':'Main Menu'}</option>{/each}{:else}{#each interactivePorts(n.data.config) as p(p.id)}<option value={p.id}>{p.label}</option>{/each}{/if}</select></label>
 {/each}
 <button onclick={run}>Run synthetic path</button>
</section>
<style>.simulation{display:grid;gap:8px;border:1px solid #fed7aa;background:#fff7ed;border-radius:10px;padding:10px;min-width:0}.simulation small{color:#78716c}.simulation label{display:grid;gap:3px;font-size:12px;color:#292524}.simulation label:has(input[type="checkbox"]){display:flex;align-items:center}.simulation input,.simulation select,.simulation button{min-width:0;max-width:100%;padding:7px;border:1px solid #d6d3d1;border-radius:6px;background:white}.simulation button{background:#c2410c;color:white;font-weight:600}</style>