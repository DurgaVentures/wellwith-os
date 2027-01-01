<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import WhatsAppInvoiceDeliveryConfig from './WhatsAppInvoiceDeliveryConfig.svelte';
 import OrderLifecycleReview from './OrderLifecycleReview.svelte';
 import CtwaOrderingControl from './CtwaOrderingControl.svelte';
 import OwnerPaymentVerification from './OwnerPaymentVerification.svelte';
 import CrmAutomationPanel from '../crm/components/CrmAutomationPanel.svelte';
 let {actorUid,accessReady,crmCaptureEnabled,legacyRetired=false,onRetired=()=>{},onOpenLegacy,businessBindings=[]}:{actorUid:string;accessReady:boolean;crmCaptureEnabled:boolean|null;legacyRetired?:boolean;onRetired?:()=>void;businessBindings?:('invoice'|'order_service')[];onOpenLegacy?:(target:'capture'|'legacy')=>void}=$props();
 type Id='invoice'|'orders'|'crm_capture'|'crm_assignment'|'crm_stale'|'crm_overdue'|'crm_reorder'|'ctwa'|'legacy'|'owner_test'|'customer_push'|'staff_push'|'dispatch_sync'|'exhibition_followup'|'role_sync'|'caller_stats';
 type Editor='invoice'|'order'|'crm'|'legacy'|'ctwa'|'pilot'|'system';
 type Card={id:Id;title:string;detail:string;steps:string[];editor:Editor;protect:string};
 const flows:Card[]=[
  {id:'invoice',title:'Automatic POS invoice PDF',detail:'Store and exhibition bills',steps:['Completed original bill or recorded invoice permission','Verify invoice, recipient permission and delivery window','Generate PDF and queue approved utility template','Existing WhatsApp invoice worker · receipt'],editor:'invoice',protect:'Invoice, consent, cancellation, conversation pause and duplicate-send protections stay in the existing worker.'},
  {id:'orders',title:'WhatsApp order status updates',detail:'Verified prepaid orders',steps:['Payment received','Ready to pack','Packed','Dispatched / verified tracking','Delivered'],editor:'order',protect:'The existing order service verifies payment, enrollment, current stage, template and one sending receipt per stage. COD and other transitions are not added here.'},
  {id:'crm_capture',title:'Incoming WhatsApp → CRM lead',detail:'Legacy managed lead capture',steps:['New inbound message','Match sender to existing identity','Create or reuse lead','Route to selected/default caller'],editor:'legacy',protect:'Uses the canonical CRM capture recipe. Its active revision must be managed in the existing editor; publishing a second flow is not a substitute.'},
  {id:'crm_assignment',title:'CRM caller assignment',detail:'Calling team, roster and workload policy',steps:['New eligible CRM lead','Review current calling team and availability','Existing assignment policy and round-robin cursor','Record assignee / leave unassigned'],editor:'crm',protect:'Uses the existing roster, assignment and audit controls. Existing assignments are not rewritten by editing the team.'},
  {id:'crm_reorder',title:'Delivered order → reorder follow-up',detail:'Product-specific staff reminders',steps:['Verified delivered order','Read Product Master reorder days','Create one eligible follow-up','Sync assignee; staff completes task'],editor:'crm',protect:'No automatic customer message, purchase or payment. Product cadence remains editable in Product Master.'},
  {id:'crm_stale',title:'Stale lead reassignment',detail:'Scheduled every 10 minutes (release gate applies)',steps:['Check untouched fresh leads','Verify SLA and no response','Reassign through current caller policy','Escalate after move limit'],editor:'crm',protect:'The existing scheduler readiness gate must allow activation. An unavailable worker cannot be enabled here.'},
  {id:'crm_overdue',title:'Overdue follow-up alerts',detail:'Scheduled every 15 minutes (release gate applies)',steps:['Check due follow-ups','Verify active assigned staff','Create private staff alert','Staff reads / acknowledges'],editor:'crm',protect:'This is a staff-only reminder; scheduler deployment and readiness are not bypassed.'},
  {id:'ctwa',title:'Legacy WhatsApp ad ordering / Pay Now',detail:'Existing prepaid ordering and payment-link controls',steps:['Eligible incoming WhatsApp enquiry','Existing interactive reply and order choices','Verify product and customer confirmation','Existing Razorpay link and payment verification'],editor:'ctwa',protect:'Configures the canonical legacy ordering path. Do not enable a second greeting or payment sender for the same conversation.'}
 ];
 const protectedFlows:Card[]=[
  {id:'legacy',title:'Published keyword and private template journeys',detail:'Existing publication and exact activation review',steps:['Verified keyword or template button','Pinned workflow version','Approved exact response / limited execution scope'],editor:'legacy',protect:'Open the canonical legacy publication controls. Configuration publication is not activation; existing visual workflows remain in the separate visual draft list.'},
  {id:'owner_test',title:'Owner payment verification (₹1 test)',detail:'Super Admin only; not a customer workflow',steps:['Explicit verified owner test','Exact keyword and confirmation','One scoped payment pilot'],editor:'pilot',protect:'Never use this pilot for customer campaigns, normal orders or repeat charges.'}
 ];
 const system:Card[]=[
  {id:'customer_push',title:'Customer app order and support push',detail:'Device and customer communication preferences',steps:['Order status or support ticket changes','Verify enabled device and preferences','Claim receipt; deliver app notification'],editor:'system',protect:'Existing app preferences and device registration control delivery. No global owner graph editor is available.'},
  {id:'staff_push',title:'New paid-order staff notification',detail:'Internal enrolled staff devices',steps:['Verified paid online order','Eligible enrolled staff devices','Existing push and receipt'],editor:'system',protect:'Staff notifications stay opt-in/device-scoped. No global canvas editing adapter is available.'},
  {id:'dispatch_sync',title:'Dispatch status sync',detail:'Core order and fulfilment consistency',steps:['Dispatch record changed','Verify linked online sale and order','Mirror current state without regressing later status'],editor:'system',protect:'A protected data projection, not a configurable message workflow. Stage editing remains in the existing order/dispatch screens.'},
  {id:'exhibition_followup',title:'Exhibition invoice → post-sale task',detail:'Identified exhibition purchase',steps:['POS exhibition sale with valid customer','Write invoice-linked follow-up (24 hours)','Staff logs follow-up call'],editor:'system',protect:'Existing billing-integrated task creation is not a separate sender. Cadence/trigger editing requires a reviewed backend adapter.'},
  {id:'role_sync',title:'Staff role claim sync',detail:'Security and access consistency',steps:['Staff profile changed','Verify role and status','Synchronize Authentication claims'],editor:'system',protect:'Core authorization service. Do not expose arbitrary trigger or permission editing through a workflow.'},
  {id:'caller_stats',title:'CRM caller activity and sales projection',detail:'Reporting consistency',steps:['Lead activity / sale changed','Validate attribution and receipt','Update idempotent caller statistics'],editor:'system',protect:'Core reporting projection; no graph edits or duplicate statistics writes.'}
 ];
 type StatusLabel={text:string;tone:'good'|'neutral'|'held'|'unknown'};
 const unknown:StatusLabel={text:'Status not checked',tone:'unknown'};
 const service:{[key:string]:StatusLabel}={legacy:{text:'Protected publication',tone:'held'},owner_test:{text:'Owner test only',tone:'held'}};
 let retiredNow=$state(false),retiring=$state(false),retirementMessage=$state(''),retirementError=$state('');
 const oldBusiness=new Set<Id>(['crm_capture','crm_assignment','crm_reorder','crm_stale','crm_overdue','ctwa']);
 const retiredConfirmed=$derived(legacyRetired||retiredNow);
 let states=$state<Partial<Record<Id,StatusLabel>>>({}),selected=$state<Id|null>(null),showProtected=$state(false),showSystem=$state(false),busy=$state(false),role=$state(''),generation=0,mounted=false;
 const cards=[...flows,...protectedFlows,...system];
 const visibleFlows=$derived(flows.filter(c=>!(retiredConfirmed&&oldBusiness.has(c.id))&&!(c.id==='invoice'&&businessBindings.includes('invoice')||c.id==='orders'&&businessBindings.includes('order_service'))));
 const focused=$derived(cards.find(c=>c.id===selected&&!(retiredConfirmed&&oldBusiness.has(c.id))&&!(c.id==='invoice'&&businessBindings.includes('invoice')||c.id==='orders'&&businessBindings.includes('order_service'))));
 const current=(g:number)=>mounted&&generation===g&&auth?.currentUser?.uid===actorUid;
 const boolStatus=(v:unknown,on='Enabled',off='Paused or not configured'):StatusLabel=>typeof v==='boolean'?{text:v?on:off,tone:v?'good':'neutral'}:unknown;
 function statusFor(c:Card):StatusLabel{
  if(c.id==='crm_capture')return accessReady?boolStatus(crmCaptureEnabled,'Legacy capture enabled','Legacy capture disabled'):unknown;
  if(c.editor==='system')return {text:'Protected service · code-defined',tone:'neutral'};
  return states[c.id]??service[c.id]??unknown;
 }
 async function rpc(name:string,input:unknown){if(!functions||!accessReady||auth?.currentUser?.uid!==actorUid)throw Error('Verified owner required.');return(await httpsCallable(functions,name,{timeout:45000})(input)).data as Record<string,unknown>;}
 function invoiceCall(action:string,input:unknown){return rpc('manageWhatsAppInvoiceDelivery',{action,input});}
 async function readRole(g:number){try{const u=auth?.currentUser;if(!u||u.uid!==actorUid)return;const c=await u.getIdTokenResult();if(current(g))role=['owner','super_admin'].includes(String(c.claims.role))?String(c.claims.role):'';}catch{if(current(g))role='';}}
 async function refresh(){
  if(busy||!accessReady||auth?.currentUser?.uid!==actorUid)return;
  const g=++generation;busy=true;states={};
  const checks=[
   (async()=>{const r=await invoiceCall('configuration',null);if(current(g))states.invoice=boolStatus(r.enabled);})(),
   (async()=>{const r=await rpc('manageWhatsAppOrderServiceMapping',{action:'status'});if(current(g))states.orders=boolStatus(r.automationEnabled);})(),
   (async()=>{const r=await rpc('manageCrmAutomation',{action:'status'}),available=r.featureAvailability as Record<string,unknown>|undefined;if(!current(g))return;states.crm_assignment=available?.roundRobinWorkload===true?boolStatus(r.roundRobinWorkloadEnabled,'Workload balancing enabled','Default routing policy'):{text:'Availability unverified',tone:'unknown'};states.crm_reorder=available?.reorder===true?boolStatus(r.reorderEnabled):{text:'Availability unverified',tone:'unknown'};states.crm_stale=available?.stale===false?{text:'Held · scheduler unverified',tone:'held'}:available?.stale===true?boolStatus(r.staleEnabled):unknown;states.crm_overdue=available?.overdue===false?{text:'Held · scheduler unverified',tone:'held'}:available?.overdue===true?boolStatus(r.overdueEnabled):unknown;})(),
   (async()=>{const r=await rpc('manageWhatsAppCtwaOrdering',{action:'status'});if(current(g))states.ctwa=boolStatus(r.enabled,'Configured · readiness checked at runtime','Off');})(),
   readRole(g)
  ];
  await Promise.allSettled(checks);if(current(g))busy=false;
 }
 async function retireOld(){
  if(retiring||busy||retiredConfirmed||!accessReady||auth?.currentUser?.uid!==actorUid)return;retiring=true;retirementError='';retirementMessage='';const uid=actorUid;try{const guardStatus=await Promise.all(['manageWhatsAppCrmLeadWorkflow','manageWhatsAppCtwaOrdering','manageCrmAutomation'].map(name=>rpc(name,{action:'status'})));if(auth?.currentUser?.uid!==uid||actorUid!==uid||!accessReady||!guardStatus.every(x=>x.retirementGuardReady===true))throw Error('Wait for all three permanent legacy activation guards to finish deploying.');const reviewed=await rpc('manageWhatsAppWorkflowDrafts',{action:'reviewLegacyBusinessRetirement'}),plan=reviewed.plan as {kind?:string;drafts?:{id:string;versionIds:string[]}[];alreadyRetired?:boolean};if(auth?.currentUser?.uid!==uid||actorUid!==uid||!accessReady||plan?.kind!=='retire_legacy_business_v1'||!Array.isArray(plan.drafts)||typeof reviewed.planDigest!=='string'||!/^[a-f0-9]{64}$/.test(reviewed.planDigest))throw Error('Exact retirement review unavailable');const result=await rpc('manageWhatsAppWorkflowDrafts',{action:'retireLegacyBusiness',expectedDigest:reviewed.planDigest,requestId:crypto.randomUUID(),confirmed:true});if(auth?.currentUser?.uid!==uid||actorUid!==uid||result.retired!==true||!Number.isSafeInteger(result.deletedDrafts)||!Number.isSafeInteger(result.deletedVersions))throw Error('Retirement receipt not confirmed');const status=await rpc('manageWhatsAppWorkflowDrafts',{action:'legacyBusinessRetirementStatus'});if(auth?.currentUser?.uid!==uid||actorUid!==uid||status.retired!==true||status.crmEnabled!==false||status.ctwaEnabled!==false||status.reorderEnabled!==false)throw Error('Retirement read-back unavailable');retiredNow=true;selected=null;retirementMessage='Removed '+result.deletedDrafts+' old CRM recipe(s) and '+result.deletedVersions+' old version(s). Existing Canvas and transactional records unchanged.';onRetired();}catch(e){if(auth?.currentUser?.uid===uid)retirementError='Retirement not confirmed. Refresh and review before retrying. '+(e instanceof Error?e.message:'');}finally{retiring=false;}
 }
 function choose(id:Id){if(!accessReady||retiring||retiredConfirmed&&oldBusiness.has(id)||auth?.currentUser?.uid!==actorUid)return;selected=selected===id?null:id;if(selected&&cards.find(c=>c.id===selected)?.editor==='crm'&&!role)void readRole(generation);}
 onMount(()=>{mounted=true;return()=>{mounted=false;generation++;};});
</script>
{#snippet card(item:Card)}
 {@const view=statusFor(item)}
 <button type="button" class="managed-card" class:selected={item.id===selected} aria-expanded={item.id===selected} disabled={!accessReady} onclick={()=>choose(item.id)}>
  <span class="card-copy"><strong>{item.title}</strong><small>{item.detail}</small></span><span class="card-status" data-tone={view.tone}>{view.text}</span><span aria-hidden="true" class="chevron">{item.id===selected?'⌃':'›'}</span>
 </button>
{/snippet}
<section class="managed-board" aria-label="Managed existing workflows">
 <header><div><h4>{retiredConfirmed?'Protected system controls':'Existing automations'}</h4><small>Edit the existing runtime, not a duplicate draft · status at last check</small></div><button type="button" disabled={busy||!accessReady} onclick={()=>void refresh()}>{busy?'Checking…':'Refresh existing status'}</button></header>
 {#if !retiredConfirmed}<div class="retirement"><small>Remove old CRM capture/assignment, reminder, SLA and legacy WhatsApp ordering configurations and their exact CRM versions. Current Canvas flows, roster, orders, payments and audit records are preserved.</small><button type="button" disabled={retiring||busy||!accessReady} onclick={()=>void retireOld()}>{retiring?'Retiring exact old automations…':'Permanently remove old automations'}</button></div>{/if}{#if retirementMessage}<p role="status">{retirementMessage}</p>{/if}{#if retirementError}<p role="alert">{retirementError}</p>{/if}
 <div class="managed-grid">{#each visibleFlows as item (item.id)}{@render card(item)}{/each}</div>
 <div class="secondary-list">
  <button type="button" class="group-toggle" aria-expanded={showProtected} onclick={()=>showProtected=!showProtected}>Protected legacy controls and tests <span>{showProtected?'−':'+'}</span></button>
  {#if showProtected}<div class="managed-grid">{#each protectedFlows as item (item.id)}{@render card(item)}{/each}</div>{/if}
  <button type="button" class="group-toggle" aria-expanded={showSystem} onclick={()=>showSystem=!showSystem}>System services (read-only) <span>{showSystem?'−':'+'}</span></button>
  {#if showSystem}<div class="managed-grid">{#each system as item (item.id)}{@render card(item)}{/each}</div>{/if}
 </div>
 {#if focused}{#key focused.id}
  <section aria-label="Managed workflow inspector" class="managed-inspector" inert={!accessReady}>
   <header><div><h4>{focused.title}</h4><small>Managed workflow graph · editable settings, fixed execution path</small></div><button type="button" onclick={()=>selected=null}>Close</button></header>
   <ol class="managed-flow" aria-label="Existing workflow steps">{#each focused.steps as step,i}<li><span>{i===0?'Trigger':i===focused.steps.length-1?'Result':'Step '+i}</span><strong>{step}</strong></li>{/each}</ol>
   <p class="boundary">{focused.protect}</p>
   {#if focused.editor==='invoice'}<WhatsAppInvoiceDeliveryConfig call={invoiceCall}/>
   {:else if focused.editor==='order'}<OrderLifecycleReview {actorUid}/>
   {:else if focused.editor==='crm'}
    {#if role}<CrmAutomationPanel uid={actorUid} {role}/>{:else}<p role="status">Verify your active owner role before opening the existing CRM controls.</p><button type="button" disabled={busy||!accessReady} onclick={()=>void refresh()}>Verify owner role</button>{/if}
   {:else if focused.editor==='ctwa'}<CtwaOrderingControl {actorUid}/>
   {:else if focused.editor==='pilot'}<OwnerPaymentVerification {actorUid}/>
   {:else if focused.editor==='legacy'}
    <p>Open the original saved workflow controls. They preserve the active revision and existing execution guards.</p>
    {#if onOpenLegacy}<button type="button" class="primary" onclick={()=>onOpenLegacy?.(focused?.id==='crm_capture'?'capture':'legacy')}>Open existing workflow editor</button>{/if}
   {:else}<p>Read-only inventory. No safe runtime editing adapter is available for this protected service yet.</p>{/if}
  </section>
 {/key}{/if}
</section>
<style>
 .managed-board,.managed-inspector{display:grid;gap:9px;min-width:0}.managed-board{border:1px solid #e6dcd3;border-radius:14px;padding:10px;background:#fff}.managed-board header,.managed-inspector header{display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0}.managed-board h4{margin:0;font-size:1rem;color:#292524}.managed-board small{display:block;color:#78716c;font-weight:400;font-size:.77rem;line-height:1.32;margin-top:2px}.managed-board button{cursor:pointer;min-height:42px;padding:8px 10px;border:1px solid #ded6d0;border-radius:9px;background:#fff;color:#292524;font-size:.82rem;max-width:100%;white-space:normal}.managed-board button:disabled{cursor:not-allowed;opacity:.6}.managed-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.managed-card{display:flex;align-items:center;justify-content:space-between;gap:6px;text-align:left;min-width:0;width:100%}.managed-card.selected{border-color:#c2410c;background:#fff7ed}.card-copy{min-width:0;flex:1;overflow-wrap:anywhere}.card-copy strong{display:block;font-size:.85rem}.card-status{white-space:normal;flex:0 1 auto;text-align:center;font-size:.69rem;font-weight:700;border-radius:8px;padding:4px 6px;max-width:36%;background:#f5f5f4;color:#57534e;overflow-wrap:anywhere}.card-status[data-tone="good"]{background:#dcfce7;color:#166534}.card-status[data-tone="held"]{background:#ffedd5;color:#9a3412}.card-status[data-tone="unknown"]{background:#f5f5f4;color:#78716c}.chevron{color:#a8a29e;font-size:1.1rem}.secondary-list{display:grid;gap:5px}.group-toggle{display:flex;width:100%;justify-content:space-between;text-align:left;background:#fafaf9!important}.managed-inspector{border:1px solid #fed7aa;border-radius:12px;background:#fff7ed;padding:10px}.managed-flow{display:flex;flex-wrap:wrap;gap:16px;list-style:none;padding:0;margin:0;counter-reset:item}.managed-flow li{display:flex;flex-direction:column;gap:4px;position:relative;flex:1 1 130px;min-width:0;border:1px solid #f0d6c0;border-radius:9px;padding:9px;background:white;text-align:left}.managed-flow li:not(:last-child)::after{content:'→';position:absolute;right:-15px;top:50%;transform:translateY(-50%);color:#c2410c;font-size:1rem;font-weight:700}.managed-flow li span{font-size:.7rem;font-weight:700;text-transform:uppercase;color:#c2410c}.managed-flow li strong{font-size:.83rem;line-height:1.35;overflow-wrap:anywhere}.boundary{padding:9px;margin:0;border-radius:8px;background:#fff;color:#57534e;font-size:.82rem;line-height:1.4}.managed-board p{font-size:.82rem;margin:0;line-height:1.4}.managed-board .primary{background:#c2410c;color:white;border-color:#c2410c}@media(max-width:700px){.managed-grid{grid-template-columns:minmax(0,1fr)}.managed-board{padding:8px}.managed-board header{align-items:flex-start}.managed-board header>button{font-size:.76rem;min-width:84px}.managed-flow{flex-direction:column;gap:15px}.managed-flow li{flex:0 1 auto;padding:7px}.managed-flow li:not(:last-child)::after{content:'↓';top:auto;bottom:-15px;right:50%;transform:translateX(50%)}.managed-card{min-height:48px!important}}
</style>
