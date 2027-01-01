<script lang="ts">
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import {untrack} from 'svelte';
 import type {ServiceStage} from '../../../functions/src/whatsapp/businessAutomationGraph';
 type Candidate={templateId:string;name:string;language:'en';body:string;variables:string[];componentDigest:string};
 type Review={version:number;automationEnabled:boolean;editable:boolean;stage:ServiceStage;candidates:Candidate[]};
 type Command={action:'canvasSelect';stage:ServiceStage;expectedVersion:number;templateId:string;expectedDigest:string;confirmed:true;requestId:string};
 let {stage,actorUid,accessReady,onChanged=()=>{}}:{stage:ServiceStage;actorUid:string;accessReady:boolean;onChanged?:()=>void}=$props();
 let review=$state<Review|null>(null),choice=$state(''),error=$state(''),notice=$state(''),busy=$state(false),pending=$state.raw<Command|null>(null),generation=0;
 const selected=$derived(review?.candidates.find(x=>x.templateId===choice));
 const current=(uid:string,g:number)=>accessReady&&auth?.currentUser?.uid===uid&&actorUid===uid&&g===generation;
 async function call(payload:unknown){if(!accessReady||!functions||auth?.currentUser?.uid!==actorUid)throw Error('Access');return (await httpsCallable(functions,'manageWhatsAppOrderServiceMapping',{timeout:45000})(payload)).data;}
 function valid(r:Review){return !!r&&r.stage===stage&&Number.isSafeInteger(r.version)&&r.version>=0&&typeof r.editable==='boolean'&&typeof r.automationEnabled==='boolean'&&Array.isArray(r.candidates)&&r.candidates.length<=100&&new Set(r.candidates.map(c=>c.templateId)).size===r.candidates.length&&r.candidates.every(c=>/^[1-9]\d{4,31}$/.test(c.templateId)&&/^[a-z0-9_]{1,128}$/.test(c.name)&&c.language==='en'&&typeof c.body==='string'&&c.body.length<=1024&&Array.isArray(c.variables)&&c.variables.length>0&&c.variables.length<=3&&c.variables.every(v=>typeof v==='string'&&v.length<=80)&&/^[a-f0-9]{64}$/.test(c.componentDigest));}
 async function load(){if(busy||pending||!accessReady)return;const uid=actorUid,g=++generation;busy=true;review=null;choice='';error='';notice='';try{const r=await call({action:'canvasCandidates',stage}) as Review;if(!current(uid,g))return;if(!valid(r))throw Error('Unverified');review=r;}catch{if(current(uid,g))error='Approved compatible templates could not be verified. Nothing changed.';}finally{if(current(uid,g))busy=false;}}
 function choose(){if(!review?.editable||!selected||pending||busy)return;if(!window.confirm('Use '+selected.name+' for this order stage? Only future events can use it; no messages are sent now.'))return;pending={action:'canvasSelect',stage,expectedVersion:review.version,templateId:selected.templateId,expectedDigest:selected.componentDigest,confirmed:true,requestId:crypto.randomUUID()};void save();}
 async function save(){const command=pending;if(!command||busy)return;const uid=actorUid,g=++generation;busy=true;error='';try{const r=await call(command) as {saved:boolean;version:number};if(!current(uid,g))return;if(r.saved!==true||r.version!==command.expectedVersion+1)throw Error('Unverified receipt');pending=null;review=null;choice='';notice='Verified template selected. No message sent.';onChanged();}catch(e){if(!current(uid,g))return;if(/failed-precondition|invalid-argument|permission-denied|unauthenticated/.test(String((e as {code?:unknown})?.code??''))){pending=null;review=null;error='Selection not saved. Turn the workflow OFF and refresh the template review.';}else error='Save could not be confirmed. Retry the exact selection.';}finally{if(current(uid,g))busy=false;}}
 $effect(()=>{const ready=accessReady,uid=actorUid,key=stage;untrack(()=>{void ready;void uid;void key;generation++;busy=false;review=null;choice='';pending=null;error='';notice='';});return()=>{generation++;};});
</script>
<div class="selector" aria-label="Select approved stage template">
 <button disabled={busy||!!pending||!accessReady} onclick={()=>void load()}>{busy?'Checking…':'Choose approved template'}</button>
 {#if review}
  {#if !review.editable}<small>Turn the workflow OFF before changing its template. Current catalogue can be previewed.</small>{/if}
  <label>Compatible approved templates<select bind:value={choice} disabled={busy||!!pending}><option value="">Select template</option>{#each review.candidates as item(item.templateId)}<option value={item.templateId}>{item.name}</option>{/each}</select></label>
  {#if !review.candidates.length}<small>No exactly compatible approved template was found.</small>{/if}
  {#if selected}<strong>{selected.name}</strong><pre>{selected.body}</pre><ol>{#each selected.variables as variable,i}<li>Slot {i+1}: {variable}</li>{/each}</ol><button disabled={!review.editable||busy||!!pending} onclick={choose}>Use selected template</button>{/if}
 {/if}
 {#if error}<small role="alert">{error}</small>{/if}{#if notice}<small role="status">{notice}</small>{/if}
 {#if pending&&!busy}<button onclick={()=>void save()}>Retry exact selection</button>{/if}
</div>
<style>.selector{display:grid;gap:5px;min-width:0;padding:7px;border:1px solid #fed7aa;border-radius:8px;background:#fff7ed}.selector label{display:grid;gap:3px;font-size:11px}.selector button,.selector select{font:inherit;font-size:12px;min-height:35px;max-width:100%;min-width:0;border:1px solid #ded6d0;background:white;border-radius:7px;padding:5px}.selector pre{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:12px;margin:0}.selector ol{padding-left:20px;margin:0;font-size:11px}.selector strong,.selector small{font-size:11px;overflow-wrap:anywhere}</style>
