<script lang="ts">
 import OrderServiceActivationControl from './OrderServiceActivationControl.svelte';
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {lifecycleStages,reviewedLifecycleRows,type LifecycleReviewRow} from './orderLifecycleReviewModel';
 let {actorUid}:{actorUid:string}=$props();
 type Status={version:number;automationEnabled:boolean;mappingEnabled:boolean;canvasActive?:boolean;canvasControlled?:boolean;configuredStages:string[]};
 type Review={version:number;reviewedAtMs:number;reviewToken:string;rows:LifecycleReviewRow[];automationEnabled:false};
 type Save={action:'save';confirmed:true;expectedVersion:number;reviewedAtMs:number;reviewToken:string};
 let status=$state<Status|null>(null),review=$state<Review|null>(null),pending=$state<Save|null>(null),busy=$state<'status'|'review'|'save'|''>(''),error=$state(''),notice=$state('');
 let mounted=true,generation=0;
 const current=(uid:string,seq:number)=>mounted&&uid===actorUid&&auth?.currentUser?.uid===uid&&seq===generation;
 const label=(state:LifecycleReviewRow['state']|undefined)=>state==='matched'?'Template matches':state==='not_found'?'Not found':state==='review_required'?'Review required':state==='catalogue_incomplete'?'List incomplete':'Not checked';
 const validVersion=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0;
 const exactStages=(v:unknown):v is string[]=>Array.isArray(v)&&v.length<=5&&new Set(v).size===v.length&&v.every(x=>lifecycleStages.some(s=>s.stage===x));
 const count=$derived(review?.rows.filter(x=>x.state==='matched').length??0);
 async function call(data:unknown){const f=functions;if(!f)throw Error('Unavailable');return (await httpsCallable(f,'manageWhatsAppOrderServiceMapping',{timeout:45000})(data)).data;}
 function parseStatus(value:unknown){const v=value as Status;if(!v||!validVersion(v.version)||typeof v.automationEnabled!=='boolean'||typeof v.mappingEnabled!=='boolean'||!exactStages(v.configuredStages))throw Error('Unverified mapping status');return v;}
 async function loadStatus(){const uid=actorUid,seq=generation;if(!current(uid,seq)||busy)return;busy='status';error='';
  try{const result=parseStatus(await call({action:'status'}));if(current(uid,seq))status=result;}
  catch{if(current(uid,seq)){status=null;error='Could not check the saved mapping. Retry.';}}
  finally{if(current(uid,seq))busy='';}
 }
 async function reviewTemplates(){const uid=actorUid,seq=generation;if(!current(uid,seq)||busy||pending||!status||status.mappingEnabled)return;busy='review';review=null;error='';notice='';
  try{const v=await call({action:'review'}) as Review;const rows=reviewedLifecycleRows(v?.rows);if(!v||v.automationEnabled!==false||!validVersion(v.version)||!Number.isSafeInteger(v.reviewedAtMs)||typeof v.reviewToken!=='string'||! /^[a-f0-9]{64}$/.test(v.reviewToken)||rows.length!==5)throw Error('Unverified review');
   if(current(uid,seq))review={...v,rows};
  }catch(e){if(current(uid,seq)){review=null;error=String((e as {code?:string})?.code??'').includes('failed-precondition')?'Current catalogue needs review. No mapping saved.':'Template catalogue unavailable. Retry before saving.';}}
  finally{if(current(uid,seq))busy='';}
 }
 async function saveMapping(){const uid=actorUid,seq=generation;if(!current(uid,seq)||busy||(!pending&&(!review||count<1)))return;
  const work:Save=pending??{action:'save',confirmed:true,expectedVersion:review!.version,reviewedAtMs:review!.reviewedAtMs,reviewToken:review!.reviewToken};pending=work;busy='save';error='';notice='';
  try{const r=await call(work) as {saved?:unknown;version?:unknown;automationEnabled?:unknown};if(r?.saved!==true||!validVersion(r.version)||r.automationEnabled!==false)throw Error('Unverified saved mapping');
   if(current(uid,seq)){pending=null;review=null;notice='Saved reviewed mapping. Order messages remain OFF.';busy='';await loadStatus();}
  }catch(e){if(!current(uid,seq))return;const code=String((e as {code?:string})?.code??'');
   if(/permission-denied|unauthenticated|failed-precondition|invalid-argument|aborted/.test(code)){pending=null;review=null;error='Mapping changed or review expired. Review again before saving.';}
   else error='Save not confirmed. Retry the same review; no duplicate mapping will be created.';
  }finally{if(current(uid,seq))busy='';}
 }
 onDestroy(()=>{mounted=false;generation++;});
</script>
<section aria-label="Order update automation" class="lifecycle">
 <header><div><strong>Order updates</strong><small>WhatsApp · five genuine order stages</small></div><span class="off">{status?.canvasActive?'CANVAS':status?.automationEnabled?'ON':'OFF'}</span></header>
 {#if status}<small>{status.canvasControlled?'Controlled by the visual workflow canvas; legacy automation is off.':status.mappingEnabled?'Automatic updates enabled':status.version>0?`Saved mapping · ${status.configuredStages.length}/5 stages`:'No saved mapping'}</small>{:else if busy==='status'}<small>Checking saved mapping…</small>{:else}<small>Saved mapping not checked</small>{/if}
 <ol>{#each lifecycleStages as stage (stage.stage)}
   {@const row=review?.rows.find(r=>r.stage===stage.stage)}
   <li><span>{stage.label}</span><span class:matched={row?.state==='matched'}>{busy==='review'?'Checking…':row?label(row.state):status?.configuredStages.includes(stage.stage)?(status?.automationEnabled?'Saved · ON':'Saved · OFF'):'Not checked'}</span></li>
 {/each}</ol>
 {#if error}<small role="status" class="warning">{error}</small>{/if}
 {#if notice}<small role="status" class="success">{notice}</small>{/if}
 <div class="controls">
  <button type="button" disabled={!!busy||!!pending||!status||status.mappingEnabled} onclick={()=>void reviewTemplates()}>{busy==='review'?'Checking catalogue…':'Review approved templates'}</button>
  {#if pending||review&&count>0}<button type="button" class="save" disabled={!!busy} onclick={()=>void saveMapping()}>{busy==='save'?'Saving…':pending?'Retry exact save':`Save ${count} reviewed mapping${count===1?'':'s'}`}</button>{/if}
  {#if !status&&busy!== 'status'}<button type="button" disabled={!!busy||!!pending} onclick={()=>void loadStatus()}>Check saved mapping</button>{/if}
 </div>
 {#if status?.configuredStages.length===5&&!status?.canvasControlled}{#key status.version}<OrderServiceActivationControl {actorUid} version={status.version} onChanged={()=>void loadStatus()}/>{/key}{/if}
 <small>Only exact approved text is mapped. Alternate dispatch templates/photos need review. Saving a mapping never sends messages.</small>
</section>
<style>
 .lifecycle{display:grid;gap:.6rem;min-width:0;border:1px solid var(--border,#dbe4df);border-radius:16px;background:var(--surface,#fff);padding:.85rem;color:inherit}
 header,li{display:flex;align-items:center;justify-content:space-between;gap:.55rem;min-width:0}
 header div{display:grid;gap:.15rem}header strong{font-size:1rem}small{font-size:.76rem;line-height:1.45;color:var(--text-muted,#5f746b);display:block}
 .off{font-size:.7rem;font-weight:700;color:#81510e;background:#fcf1d9;border-radius:999px;padding:.25rem .5rem;white-space:nowrap}
 ol{display:grid;gap:.35rem;list-style:none;margin:0;padding:0}li{font-size:.8rem;border-bottom:1px solid var(--border,#e5eae7);padding:.4rem 0}li span:last-child{font-size:.72rem;color:#956514;text-align:right}li span.matched{color:#166a44;font-weight:600}
 .lifecycle .controls{display:flex;flex-wrap:wrap;gap:.5rem}.lifecycle .controls button{max-width:100%;min-height:44px;border:1px solid var(--border,#dbe4df);border-radius:10px;padding:.45rem .8rem;background:transparent;color:inherit;font:inherit;font-size:.82rem;font-weight:650;cursor:pointer}
 .lifecycle .controls button.save{background:#315d45;color:white;border-color:#315d45}.lifecycle .controls button:disabled{opacity:.6;cursor:wait}button:focus-visible{outline:2px solid #28664b;outline-offset:2px}.warning{color:#935016}.success{color:#166a44}
</style>
