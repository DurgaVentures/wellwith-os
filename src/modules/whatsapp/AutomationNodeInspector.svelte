<script lang="ts">
 import {getContext} from 'svelte';
 import AutomationStageTemplateSelector from './AutomationStageTemplateSelector.svelte';
 import WhatsAppInvoiceDeliveryConfig from './WhatsAppInvoiceDeliveryConfig.svelte';
 import OrderLifecycleReview from './OrderLifecycleReview.svelte';
 import AutomationCheckoutEditor from './AutomationCheckoutEditor.svelte';
 import {CHECKOUT_QUOTE_KIND,CHECKOUT_CONFIRM_KIND} from '../../../functions/src/whatsapp/automationCheckoutModel';
 import AutomationAddressFormEditor from './AutomationAddressFormEditor.svelte';
 import {ADDRESS_FLOW_KIND} from '../../../functions/src/whatsapp/automationAddressFormModel';
 import AutomationInteractiveMessageEditor from './AutomationInteractiveMessageEditor.svelte';
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import {BUSINESS_ACTIONS,BUSINESS_TRIGGERS,ORDER_STAGE_ACTION,ORDER_STAGE_TRIGGER,SERVICE_STAGE_LABELS,type ServiceStage} from '../../../functions/src/whatsapp/businessAutomationGraph';
 import {palette,defaultConfig,type WorkflowNode} from '../../../functions/src/whatsapp/automationWorkflowModel';
 let {node,actorUid,accessReady=true,workflowId='',draftRevision=0,draftDirty=true,onChange,onRemove}:{node:WorkflowNode;actorUid:string;accessReady?:boolean;workflowId?:string;draftRevision?:number;draftDirty?:boolean;onChange:(config:Record<string,unknown>)=>void;onRemove:()=>void}=$props();
 let c=$derived(node.data.config),kind=$derived(node.data.kind);
 const stageDetails=getContext<(()=>{stage:ServiceStage;state:string;name?:string;body?:string;expectedName:string;notice?:{name:string;body:string;state:string;providerStatus?:string}}[])|undefined>('wellwith-order-stage-details');
 const refreshMapping=getContext<(()=>void)|undefined>('wellwith-order-template-refresh');
 const selectedTemplate=$derived(stageDetails?.().find(row=>row.stage===c.stage));
 const choices:Record<string,string[]>={match:['any','keyword','exact'],origin:['meta_whatsapp','direct_whatsapp'],to:['accepted','dispatched','delivered'],state:['pending_2h','paid','failed'],timezone:['Asia/Kolkata'],policy:['existing_round_robin','staff'],stage:['new','contacted','follow_up','converted','lost'],recipient:['assignee','owner'],team:['sales','support','dispatch','telecaller','manager'],field:['conversation.windowOpen','lead.stage','lead.tags','order.totalPaise','reply.choice'],op:['eq','gte','lte']};
 const labels:Record<string,string>={body:'Message text',productId:'Product master ID (draft reference)',value:'Value',onceAt:'Scheduled timestamp (ISO)',staffUid:'Staff UID (draft reference)',tagId:'Tag ID (planned)',minutes:'Minutes',message:'Alert text'};
 let transportOpen=$state(false);
 async function invoiceCall(action:string,input:unknown){if(!accessReady||!functions||auth?.currentUser?.uid!==actorUid)throw Error('Verified owner required.');return (await httpsCallable(functions,'manageWhatsAppInvoiceDelivery',{timeout:45000})({action,input})).data;}
 let media=$state<Array<{id:string;name:string;mimeType:string}>>([]),templates=$state<Array<{id:string;name:string;language:string;status:string}>>([]),loading=$state(false),error=$state('');
 let selection=$derived(palette.find(p=>p[1]===kind)?.[2]??kind);
 function set(k:string,v:unknown){if(k==='field'){onChange({...c,field:v,op:'eq',value:v==='conversation.windowOpen'?true:v==='order.totalPaise'?0:v==='lead.stage'?'new':''});return;}if(k==='match'&&v==='any'){onChange({...c,match:v,value:''});return;}if(k==='policy'&&v==='existing_round_robin'){onChange({...c,policy:v,staffUid:''});return;}onChange({...c,[k]:v});}
 async function load(type:'media'|'templates'){if(loading||!accessReady||!functions||auth?.currentUser?.uid!==actorUid)return;loading=true;error='';try{const r=await httpsCallable(functions,type==='media'?'manageWhatsAppMedia':'manageWhatsAppTemplates')({action:'list'});if(!accessReady||auth?.currentUser?.uid!==actorUid)return;const d=r.data as any;if(type==='media')media=(d.media??[]).filter((x:any)=>typeof x.id==='string'&&/^(video|image)\//.test(x.mimeType));else templates=(d.templates??[]).filter((x:any)=>x.status==='APPROVED'&&typeof x.id==='string');}catch{error='Could not load saved items. Try again.';}finally{loading=false;}}
 function setHeader(k:string,v:string){const h=c.header as {kind:string;mediaId:string};set('header',{...h,[k]:v,...(k==='kind'?{mediaId:''}:{})});}
 function setTemplate(id:string){const t=templates.find(t=>t.id===id);if(t)onChange({...c,templateId:t.id,name:t.name,language:t.language,variableMap:[]});}
</script>
<aside class="inspector" aria-label="Node inspector">
 <div class="title"><span>{node.type}</span><strong>{selection}</strong><small>Configuration only; not a live action.</small></div>
 {#if error}<p role="alert">{error}</p>{/if}
 {#if kind===ORDER_STAGE_ACTION}
   <strong>{selectedTemplate?.name??selectedTemplate?.expectedName??'Protected stage template'}</strong>
   {#if selectedTemplate?.state==='saved_verified'}<label>Saved approved template body<textarea value={selectedTemplate.body??''} readonly rows="5"></textarea></label><small>Existing approved mapping; live delivery revalidates approval. Choose a compatible approved template below. Approved wording is not edited directly.</small>{:else}<small>Saved mapping proof unverified. Review the protected template mapping rather than entering arbitrary message text.</small>{/if}
   <small>Declared contact notice: {selectedTemplate?.notice?.name??'Approval not checked'} · {selectedTemplate?.notice?.state==='matched'?'Approved':selectedTemplate?.notice?.providerStatus==='PENDING'?'Pending Meta approval':'Not ready'}</small>
   {#if selectedTemplate?.notice}<label>Static notice (no private details)<textarea value={selectedTemplate.notice.body} readonly rows="4"></textarea></label>{/if}
   <AutomationStageTemplateSelector stage={c.stage as ServiceStage} {actorUid} {accessReady} onChanged={()=>refreshMapping?.()}/>
 {/if}
 {#if kind===BUSINESS_TRIGGERS.invoice}<small>Completed eligible sale or its recorded permission event. Choose sales channels; invoice integrity, permission and deduplication checks remain mandatory.</small>{:else if kind===BUSINESS_ACTIONS.invoice}<small>Verified original invoice PDF utility template and existing delivery worker. No second sender is created; template and PDF checks remain protected.</small>{:else if kind===BUSINESS_TRIGGERS.order_service}<small>Current verified paid order transition or exact tracking enrichment, never an old order replay.</small>{:else if kind===BUSINESS_ACTIONS.order_service}<small>Choose each status to send through its existing approved utility template. Order payment, enrollment, STOP and duplicate checks remain mandatory.</small>{/if}
 {#if kind==='whatsapp.interactive'}<AutomationInteractiveMessageEditor config={c} {actorUid} {accessReady} {onChange}/>{:else if kind===CHECKOUT_QUOTE_KIND||kind===CHECKOUT_CONFIRM_KIND}<AutomationCheckoutEditor {kind} config={c} {actorUid} {accessReady} {onChange}/>{:else if kind===ADDRESS_FLOW_KIND}<AutomationAddressFormEditor config={c} {onChange} {actorUid} {accessReady} {workflowId} {draftRevision} {draftDirty} nodeId={node.id}/>{:else}
 {#each Object.entries(c) as [key,value]}
  {#if kind===ORDER_STAGE_ACTION&&key==='stage'}<small>Stage: {SERVICE_STAGE_LABELS[value as ServiceStage]} · fixed router branch</small>
  {:else if key==='header'}
   {@const header=value as {kind:string;mediaId:string}}
   <label>Media header<select value={header.kind} onchange={e=>setHeader('kind',e.currentTarget.value)}><option value="none">None</option><option value="video">Video</option><option value="image">Image</option></select></label>
   {#if header.kind!=='none'}<button disabled={loading||!accessReady} onclick={()=>void load('media')}>Load saved media</button><label>Saved file<select value={header.mediaId} onchange={e=>setHeader('mediaId',e.currentTarget.value)}><option value="">Choose saved file</option>{#if header.mediaId&&!media.some(m=>m.id===header.mediaId)}<option value={header.mediaId}>Saved reference</option>{/if}{#each media.filter(m=>m.mimeType.startsWith(header.kind+'/')) as m}<option value={m.id}>{m.name}</option>{/each}</select></label>{/if}
  {:else if key==='buttons'}
   {@const buttons=value as Array<{id:string;title:string}>}
   <strong>Buttons · {buttons.length}/3</strong>{#each buttons as b,i}<label>Button {i+1} title<input maxlength="20" value={b.title} oninput={e=>set(key,buttons.map(x=>x.id===b.id?{...x,title:e.currentTarget.value}:x))}/></label>{#if buttons.length>1}<button onclick={()=>set(key,buttons.filter(x=>x.id!==b.id))}>Remove button {i+1}</button>{/if}{/each}
   <button disabled={buttons.length>=3} onclick={()=>set(key,[...buttons,{id:'b'+crypto.randomUUID().replaceAll('-','').slice(0,16),title:''}])}>＋ Add button</button>
  {:else if key==='templateId'}<button disabled={loading||!accessReady} onclick={()=>void load('templates')}>Load approved templates</button><label>Approved template<select value={String(value)} onchange={e=>setTemplate(e.currentTarget.value)}><option value="">Choose template</option>{#if value&&!templates.some(t=>t.id===value)}<option value={String(value)}>{String(c.name)} · {String(c.language)}</option>{/if}{#each templates as t}<option value={t.id}>{t.name} · {t.language}</option>{/each}</select></label>
  {:else if key==='variableMap'}
   {@const mapping=value as Array<{slot:number;variable:string}>}
   <strong>Body variables</strong>{#each mapping as m,i}<label>Slot {m.slot}<select value={m.variable} onchange={e=>set(key,mapping.map((a,j)=>i===j?{...a,variable:e.currentTarget.value}:a))}>{#each ['customer.name','customer.city','product.name','product.mrp','product.reviewedPrepaidPrice','order.totalPaise','exhibition.name'] as v}<option value={v}>{v}</option>{/each}</select></label><button onclick={()=>set(key,mapping.filter((_,j)=>i!==j))}>Remove variable</button>{/each}<button disabled={mapping.length>=20} onclick={()=>set(key,[...mapping,{slot:Array.from({length:20},(_,i)=>i+1).find(n=>!mapping.some(m=>m.slot===n)),variable:'customer.name'}])}>＋ Add variable</button>
  {:else if kind==='whatsapp.approved_template'&&['name','language'].includes(key)}<small>{key}: {String(value)}</small>
  {:else if key==='body'||key==='message'}<label>{labels[key]}<textarea maxlength={key==='body'?1024:500} rows="5" value={String(value)} oninput={e=>set(key,e.currentTarget.value)}></textarea></label>
  {:else if key==='value'&&kind==='compare'&&c.field==='lead.stage'}<label>Stage<select value={String(value)} onchange={e=>set(key,e.currentTarget.value)}>{#each choices.stage as v}<option value={v}>{v}</option>{/each}</select></label>
  {:else if choices[key]}<label>{labels[key]??key}<select value={String(value)} onchange={e=>set(key,e.currentTarget.value)}>{#each choices[key].filter(v=>key!=='op'||c.field==='order.totalPaise'||v==='eq') as v}<option value={v}>{v}</option>{/each}</select></label>
  {:else if typeof value==='boolean'}<label><input type="checkbox" checked={value} onchange={e=>set(key,e.currentTarget.checked)}/> {({store:'Store',exhibition:'Exhibition',online:'Online',b2b:'B2B',confirmation:'Payment confirmed',packing:'Ready to pack',packed:'Packed',dispatched:'Dispatched / tracking',delivered:'Delivered'} as Record<string,string>)[key]??labels[key]??key}</label>
  {:else if typeof value==='number'}<label>{labels[key]??key}<input type="number" min={key==='minutes'?1:0} max={key==='minutes'?43200:1000000000} value={value} onchange={e=>set(key,Number(e.currentTarget.value))}/></label>
  {:else if key==='value'&&kind==='whatsapp.inbound'&&c.match==='any'||key==='staffUid'&&c.policy==='existing_round_robin'}<!-- no selection required -->
  {:else}<label>{labels[key]??key}<input value={String(value??'')} maxlength="150" oninput={e=>set(key,e.currentTarget.value)}/></label>{/if}
 {/each}
 {/if}
 {#if kind===BUSINESS_ACTIONS.invoice||kind===BUSINESS_ACTIONS.order_service||kind===ORDER_STAGE_ACTION}<button disabled={!accessReady} onclick={()=>transportOpen=!transportOpen}>{transportOpen?'Close protected template settings':'Review protected delivery template settings'}</button>{#if transportOpen}{#if kind===BUSINESS_ACTIONS.invoice}<WhatsAppInvoiceDeliveryConfig call={invoiceCall}/>{:else}<OrderLifecycleReview {actorUid}/>{/if}{/if}{/if}
 <button onclick={()=>onChange(kind===ORDER_STAGE_ACTION?{stage:c.stage,enabled:true}:defaultConfig(kind))}>Reset node fields</button><button class="remove" onclick={onRemove}>Remove node from draft</button>
</aside>
<style>.inspector{display:grid;gap:10px;align-content:start;padding:12px;min-width:0;color:#292524}.title{display:grid;gap:4px}.title span{font-size:10px;text-transform:uppercase;color:#c2410c;font-weight:700}.title small,small{font-size:11px;color:#78716c}.inspector label{display:grid;gap:4px;font-size:12px;font-weight:650}.inspector input:not([type=checkbox]),.inspector textarea,.inspector select,.inspector button{box-sizing:border-box;width:100%;min-width:0;min-height:40px;border:1px solid #fed7aa;border-radius:8px;padding:8px;background:#fff;color:#292524;font:inherit;font-size:12px}.inspector button{text-align:left;cursor:pointer;background:#fff7ed}.inspector .remove{color:#9a3412}.inspector p{font-size:12px;color:#9a3412}</style>
