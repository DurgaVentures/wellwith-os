<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 let {actorUid,version,onChanged}:{actorUid:string;version:number;onChanged:()=>void}=$props();
 type Status={generation:number;version:number;automationEnabled:boolean;configuredStages:string[]};
 type Review=Status&{reviewToken:string;reviewedAtMs:number};
 type Request={action:'enable';confirmed:true;expectedVersion:number;expectedGeneration:number;reviewToken:string;reviewedAtMs:number}|{action:'pause';confirmed:true;expectedGeneration:number};
 let status=$state<Status|null>(null),review=$state<Review|null>(null),pending=$state<Request|null>(null),busy=$state(false),notice=$state('');
 let mounted=true,seq=0;
 const active=(s:number)=>mounted&&seq===s&&auth?.currentUser?.uid===actorUid;
 const valid=(r:unknown):r is Status=>{const x=r as Status;return !!x&&Number.isSafeInteger(x.generation)&&x.generation>=0&&x.version===version&&typeof x.automationEnabled==='boolean'&&Array.isArray(x.configuredStages)&&x.configuredStages.length===5&&new Set(x.configuredStages).size===5&&x.configuredStages.every(k=>['confirmation','packing','packed','dispatched','delivered'].includes(k));};
 async function invoke(action:'status'|'review'|'enable'|'pause'){
  const f=functions;if(!f||busy||auth?.currentUser?.uid!==actorUid)return;
  let work:Request|{action:'status'|'review'}={action:action==='review'?'review':'status'};
  if(action==='enable'){if(pending?.action==='enable')work=pending;else if(review)work={action:'enable',confirmed:true,expectedVersion:review.version,expectedGeneration:review.generation,reviewToken:review.reviewToken,reviewedAtMs:review.reviewedAtMs};else return;pending=work;}
  if(action==='pause'){if(pending?.action==='pause')work=pending;else if(status?.automationEnabled)work={action:'pause',confirmed:true,expectedGeneration:status.generation};else return;pending=work;}
  const stamp=++seq;busy=true;notice='';
  try{const v=(await httpsCallable(f,'manageWhatsAppOrderServiceActivation',{timeout:45000})(work)).data;
   if(!active(stamp))return;if(!valid(v))throw Error('unverified');
   if(action==='review'){const r=v as Review;if(r.automationEnabled||typeof r.reviewToken!=='string'||! /^[a-f0-9]{64}$/.test(r.reviewToken)||!Number.isSafeInteger(r.reviewedAtMs))throw Error('unverified');review=r;}
   else{status=v;review=null;pending=null;if(action==='enable'||action==='pause'){notice=v.automationEnabled?'Enabled for future eligible verified orders. No old orders replayed.':'Paused. No new messages are sent; withdrawal remains available.';onChanged();}}
  }catch(e){if(!active(stamp))return;const code=String((e as {code?:string})?.code??'');if(/permission-denied|unauthenticated|failed-precondition|invalid-argument|aborted/.test(code)){pending=null;review=null;status=null;notice='Current approval or configuration changed. Check status and review again.';}else notice=pending?'Result unconfirmed. Retry the exact same action or check current status.':'Could not verify status. Retry.';}
  finally{if(active(stamp))busy=false;}
 }
 onDestroy(()=>{mounted=false;seq++;});
</script>
<div class="activation" aria-label="Order notification activation">
 <small>Automatic order updates apply only to future prepaid orders with independently verified order-only WhatsApp consent. No past-order replay, COD or marketing.</small>
 {#if notice}<small role="status">{notice}</small>{/if}
 <div class="actions">
  {#if !status}<button type="button" disabled={busy||!!pending} onclick={()=>void invoke('status')}>Check automation status</button>
  {:else if status.automationEnabled}<button type="button" disabled={busy||pending?.action==='enable'} onclick={()=>void invoke('pause')}>{pending?.action==='pause'?'Retry exact pause':'Pause automatic updates'}</button>
  {:else}<button type="button" disabled={busy||!!pending} onclick={()=>void invoke('review')}>Review and enable</button>{/if}
  {#if review||pending?.action==='enable'}<button type="button" class="enable" disabled={busy} onclick={()=>void invoke('enable')}>{pending?.action==='enable'?'Retry exact enable':'Enable future verified order updates'}</button>{/if}
  {#if pending}<button type="button" disabled={busy} onclick={()=>void invoke('status')}>Check result</button>{/if}
 </div>
</div>
<style>.activation{display:grid;gap:8px;border-top:1px solid #dbe4df;padding-top:9px}.activation small{font-size:.76rem;line-height:1.4}.actions{display:flex;flex-wrap:wrap;gap:8px}.actions button{min-height:44px;border-radius:10px;border:1px solid #dbe4df;background:transparent;color:inherit;font:inherit;font-size:.8rem;padding:7px 12px;font-weight:650}.actions button.enable{background:#315d45;color:white}.actions button:disabled{opacity:.55}</style>