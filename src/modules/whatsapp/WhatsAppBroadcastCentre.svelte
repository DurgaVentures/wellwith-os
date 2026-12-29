<script lang="ts">
 import {onMount} from 'svelte';
 import {onAuthStateChanged} from 'firebase/auth';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {inspectBroadcastTemplateVariables,mapVerifiedBroadcastVariables,type AudienceMode,type VariableSource} from '../../../functions/src/whatsapp/exhibitionBroadcastVariables';
 import ExhibitionInstallCrossEventReview from './ExhibitionInstallCrossEventReview.svelte';
 type EventChoice={id:string;eventName:string;startDate:string;endDate:string;revision:string;legacy?:boolean};
 type Template={id:string;name:string;body:string;language:string;category:string;status:string};
 type History={id:string;templateName:string;state:string;count:number;createdAt:number};
 type Result={id:string;state:string;counts:Record<string,number>;failures:{recipientId:string;mobileSuffix:string;state:string;eventLabel:string;errorCode:number|null}[];failureListTruncated:boolean};
 let events=$state<EventChoice[]>([]),templates=$state<Template[]>([]),history=$state<History[]>([]),results=$state<Result|null>(null);
 let audience=$state<AudienceMode>('exhibitions_all'),templateId=$state(''),selectedIds=$state<string[]>([]),mapping=$state<VariableSource|' '>(' '),uid=$state(''),busy=$state(false),error=$state(''),notice=$state('');
 let generation=0;
 const chosen=$derived(templates.find(t=>t.id===templateId));
 const chosenEvents=$derived(audience==='exhibitions_all'?events:events.filter(e=>selectedIds.includes(e.id)));
 const inspect=$derived(chosen?inspectBroadcastTemplateVariables(chosen,audience):null);
 const sample=$derived(chosen&&mapping!==' '?mapVerifiedBroadcastVariables(chosen,audience,[{index:1,source:mapping}],chosenEvents.find(e=>!e.legacy)?.eventName??''):null);
 const statuses:Record<string,string>={queued:'Queued',held:'Held for review',sending:'Sending · not confirmed',accepted:'Accepted by provider',sent:'Sent',delivered:'Delivered',read:'Read',failed:'Failed',undeliverable:'Undeliverable (reason may vary)',invalid_number:'Invalid number',confirmed_no_account:'Confirmed no account',uncertain:'Uncertain · do not retry'};
 function clear(){events=[];templates=[];history=[];results=null;selectedIds=[];templateId='';mapping=' ';notice='';error='';busy=false;}
 async function call(action:string,fields:Record<string,unknown>={}){if(!functions||!uid)throw Error('Sign in as Owner or Super Admin.');return (await httpsCallable(functions,'manageWhatsAppBroadcastCentre')({action,...fields})).data as any;}
 async function refresh(){
  if(busy||!uid)return;busy=true;error='';const stamp=generation,actor=uid;
  try{const data=await call('list');if(stamp!==generation||uid!==actor||auth?.currentUser?.uid!==actor)return;
   events=data.events??[];history=data.campaigns??[];
   if(!functions)return;
   const t=(await httpsCallable(functions,'manageWhatsAppTemplates')({action:'list'})).data as any;
   if(stamp!==generation||uid!==actor||auth?.currentUser?.uid!==actor)return;
   templates=(t.templates??[]).filter((x:Template)=>x.status==='APPROVED'&&x.category==='MARKETING');
  }catch{if(stamp===generation){clear();error='Broadcast Centre is available only to an authorized Owner or Super Admin. Refresh if authorized.';}}
  finally{if(stamp===generation)busy=false;}
 }
 onMount(()=>{if(!auth)return;return onAuthStateChanged(auth,user=>{generation++;clear();uid=user?.uid??'';if(uid)void refresh();});});
 async function preview(){
  if(!chosen||!inspect?.supported||mapping===' '||!chosenEvents.length||busy)return;busy=true;notice='';error='';const stamp=generation;
  try{const r=await call('preview',{templateId:chosen.id,audience,events:chosenEvents.map(e=>({id:e.id,revision:e.revision})),mapping:[{index:1,source:mapping}]});if(stamp===generation)notice=r.state==='review_required'?'Recipient review is held. Verified paper permissions, withdrawal reconciliation and exact template metadata are required before approval.':'Preview not released.';}
  catch{if(stamp===generation)error='Could not verify the audience.';}finally{if(stamp===generation)busy=false;}
 }
 async function openResult(id:string){if(busy)return;busy=true;let stamp=generation;results=null;try{const r=await call('results',{campaignId:id});if(generation===stamp)results=r;}catch{if(generation===stamp)error='Campaign results unavailable.';}finally{if(generation===stamp)busy=false;}}
 function changeAudience(){selectedIds=[];mapping=' ';notice='';}
</script>
<section class="centre" aria-label="WhatsApp Broadcast Centre">
 <header><div><small>WELLWITH · WHATSAPP</small><h2>Broadcast Centre</h2><p>Review eligible customers, approved templates and campaign results.</p></div><button onclick={()=>void refresh()} disabled={busy}>Refresh</button></header>
 {#if error}<p role="alert" class="warning">{error}</p>{/if}
 <div class="panel"><h3>1 · Choose approved template</h3><label>Marketing template<select bind:value={templateId} onchange={()=>{mapping=' ';notice='';}}><option value="">Select approved template</option>{#each templates as t(t.id)}<option value={t.id}>{t.name} · {t.language}</option>{/each}</select></label>{#if chosen}<p class="preview">{chosen.body}</p>{/if}</div>
 <div class="panel"><h3>2 · Audience</h3><label>Customer group<select bind:value={audience} onchange={changeAudience}><option value="exhibitions_all">All exhibitions</option><option value="exhibitions_selected">Selected exhibitions</option><option value="customers_all" disabled>All eligible customers · not yet available</option><option value="store" disabled>Store customers · not yet available</option><option value="online" disabled>Online customers · not yet available</option><option value="custom_list" disabled>Custom list · not yet available</option></select></label>
 {#if audience==='exhibitions_selected'}<div class="event-list">{#each events as e(e.id)}<label class="tick"><input type="checkbox" value={e.id} bind:group={selectedIds}/><span>{e.eventName}<small>{e.startDate} – {e.endDate}{e.legacy?' · legacy review required':''}</small></span></label>{/each}</div>{/if}
 {#if audience==='exhibitions_all'}<ExhibitionInstallCrossEventReview events={chosenEvents}/>{/if}</div>
 <div class="panel"><h3>3 · Template variables</h3>{#if inspect}{#each inspect.variables as variable(variable.index)}<label>Variable {variable.index} · source<select bind:value={mapping} disabled={!inspect.supported||variable.index!==1}><option value=" ">Choose a value source</option>{#each variable.sources as source}<option value={source}>{source==='exhibition_name'?'Exhibition name':source}</option>{/each}<option disabled>Verified customer name · unavailable</option><option disabled>Campaign product name · unavailable</option><option disabled>Owner custom text · unavailable</option></select></label>{/each}{#if !inspect.supported}<small>This approved template is not supported by the verified exhibition mapping yet.</small>{/if}{:else}<small>Select a template first.</small>{/if}
 {#if sample?.ready}<p class="preview">{sample.preview}</p>{/if}</div>
 <div class="panel"><h3>4 · Review campaign</h3><p>No message is sent during preview. The recipient list must be verified, deduplicated and approved.</p><button class="primary" disabled={busy||!inspect?.supported||mapping===' '||!chosenEvents.length} onclick={()=>void preview()}>Review audience</button>{#if notice}<p class="warning" role="status">{notice}</p>{/if}<button disabled>Approve and queue · release pending</button><button disabled>Schedule · not available</button></div>
 <div class="panel"><h3>Campaign history</h3>{#each history as h(h.id)}<button class="history" disabled={busy} onclick={()=>void openResult(h.id)}><span>{h.templateName}<small>{h.state} · {h.count} recipients</small></span>View results ›</button>{:else}<small>No recorded campaigns.</small>{/each}
 {#if results}<div class="counts">{#each Object.entries(results.counts) as [state,count]}<div><small>{statuses[state]??state}</small><b>{count}</b></div>{/each}</div><h3>Failures and review</h3>{#each results.failures as f(f.recipientId)}<div class="failure"><b>•••• {f.mobileSuffix}</b><span>{statuses[f.state]??f.state}</span><small>{f.eventLabel}{f.errorCode?' · code '+f.errorCode:''}</small></div>{:else}<small>No failed or held recipients.</small>{/each}{#if results.failureListTruncated}<small>First 100 failure/review records only; totals include all.</small>{/if}<p class="warning">Undeliverable does not prove that a number has no WhatsApp account. No automatic retry.</p>{/if}</div>
</section>
<style>
.centre{display:grid;gap:12px;margin:auto;max-width:1000px;color:#203f31}header{display:flex;justify-content:space-between;align-items:flex-start;gap:8px}h2,h3,p{margin:4px 0}small{color:#5e7565;display:block;overflow-wrap:anywhere}.panel{display:grid;gap:10px;border:1px solid #d9e6db;border-radius:12px;padding:12px;background:#fff}label{display:grid;gap:5px;font-weight:650}select,button{padding:10px;border:1px solid #cbdccf;border-radius:8px;background:#fff;color:#203f31;max-width:100%;min-width:0}button{cursor:pointer;font-weight:650}button:disabled{background:#e5e7e6;color:#68776c;cursor:not-allowed}.primary:not(:disabled){background:#116845;color:#fff;border-color:#116845}.warning{background:#fff4df;color:#664f22;border-radius:8px;padding:8px}.preview{background:#e6f4e9;white-space:pre-wrap;padding:10px;border-radius:10px;overflow-wrap:anywhere}.event-list{display:grid;gap:8px}.tick{display:flex;gap:8px;align-items:flex-start}.tick input{width:18px;height:18px;flex-shrink:0}.history{display:flex;justify-content:space-between;text-align:left;gap:8px}.counts{display:grid;gap:7px;grid-template-columns:repeat(2,minmax(0,1fr))}.counts>div,.failure{border:1px solid #d9e6db;border-radius:8px;padding:8px;display:grid;gap:4px}.counts b{font-size:20px}@media(min-width:700px){.counts{grid-template-columns:repeat(4,minmax(0,1fr))}}
</style>