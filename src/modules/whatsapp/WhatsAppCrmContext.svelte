<script lang="ts">
 import {onMount} from 'svelte';
 import {onIdTokenChanged} from 'firebase/auth';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import CrmStatusPill from '../crm/components/CrmStatusPill.svelte';
 import {isCrmStatus,type CrmStatus} from '../crm/crmStatusLabels';
 import {requestLinkedCrmLead} from './crmLeadLink';

 let {conversationId,actorUid,visible,online}:{conversationId:string;actorUid:string;visible:boolean;online:boolean}=$props();
 const stages:Record<string,string>={new:'Fresh',contacted:'Contacted',follow_up:'Follow-up',converted:'Converted',lost:'Lost'};
 const outcomes:Record<string,string>={answered:'Answered',no_answer:'Not answered',busy:'Busy',switched_off:'Switched off',interested:'Interested',not_interested:'Not interested',callback:'Callback'};
 type LeadContext={leadId:string;stage:string;lastCallOutcome:string|null;verifiedStatus?:CrmStatus};
 let lead:LeadContext|null=$state(null),status=$state<'idle'|'loading'|'ready'|'unavailable'|'error'|'expired'>('idle');
 let activeUid=$state(''),generation=0,timer:ReturnType<typeof setTimeout>|undefined;
 let mounted=false;
 function reset(){
  generation++;clearTimeout(timer);lead=null;status='idle';
 }
 function valid(value:unknown):value is LeadContext{
  if(!value||typeof value!=='object')return false;
  const x=value as Record<string,unknown>;
  return typeof x.leadId==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x.leadId)&&typeof x.stage==='string'&&Object.hasOwn(stages,x.stage)&&(x.lastCallOutcome===null||typeof x.lastCallOutcome==='string'&&Object.hasOwn(outcomes,x.lastCallOutcome))&&(x.verifiedStatus===undefined||isCrmStatus(x.verifiedStatus));
 }
 async function refresh(navigateId?:string){
  if(!mounted||!visible||!online||!auth||!functions||activeUid!==actorUid||auth.currentUser?.uid!==actorUid||!actorUid)return;
  if(status==='loading')return;
  const uid=actorUid,id=conversationId,request=++generation;
  clearTimeout(timer);lead=null;status='loading';
  const current=()=>mounted&&visible&&online&&generation===request&&activeUid===uid&&auth?.currentUser?.uid===uid&&conversationId===id&&actorUid===uid;
  try{
   const result=await httpsCallable<{conversationId:string},{lead:unknown}>(functions,'getWhatsAppCrmLeadContext')({conversationId:id});
   if(!current())return;
   if(!valid(result.data?.lead)){status='unavailable';return;}
   const verified=result.data.lead;
   if(navigateId&&navigateId!==verified.leadId){status='unavailable';return;}
   lead=verified;status='ready';
   timer=setTimeout(()=>{if(current()){lead=null;status='expired';}},30000);
   if(navigateId)requestLinkedCrmLead(uid,verified.leadId);
  }catch{
   if(current())status='error';
  }
 }
 onMount(()=>{
  mounted=true;
  if(auth){
   const stop=onIdTokenChanged(auth,user=>{reset();activeUid=user?.uid??'';if(activeUid===actorUid&&visible&&online)void refresh();});
   return ()=>{mounted=false;reset();stop();};
  }
  return ()=>{mounted=false;reset();};
 });
 // Mount or re-open the detail pane, but never poll every conversation.
 $effect(()=>{
  const enabled=visible&&online&&actorUid&&activeUid===actorUid;
  if(!enabled)reset();
  else if(status==='idle')void refresh();
 });
</script>
<section class="crm-link-card" aria-label="CRM lead status">
 <div class="crm-link-title"><strong>CRM lead</strong><button type="button" class="crm-link-refresh" aria-label="Refresh CRM lead" title="Refresh CRM lead" disabled={!online||!visible||status==='loading'||activeUid!==actorUid} onclick={()=>void refresh()}>↻</button></div>
 {#if visible&&online&&activeUid===actorUid&&status==='ready'&&lead}
  <div class="crm-link-row"><span>Lead status</span><CrmStatusPill status={lead.verifiedStatus??null}/></div>
  <div class="crm-link-row"><span>Pipeline</span><b>{stages[lead.stage]}</b></div>
  <div class="crm-link-row"><span>Last call</span><b>{lead.lastCallOutcome?outcomes[lead.lastCallOutcome]:'No recognized result'}</b></div>
  <button type="button" class="crm-link-open" onclick={()=>void refresh(lead?.leadId)}>Open CRM lead →</button>
 {:else}
  <small role="status">{status==='loading'?'Checking CRM link…':status==='error'?'CRM link could not be checked. Retry.':status==='expired'?'Refresh to check current CRM status.':'CRM link unavailable'}</small>
  {#if status==='unavailable'}<small>Review Lead fields if available. Existing unmatched links need manager review; do not create a duplicate.</small>{/if}
 {/if}
</section>
<style>
 .crm-link-card{display:grid;gap:8px;min-width:0;padding:10px;border:1px solid #dce7db;border-radius:12px;background:#f8fbf7}.crm-link-title,.crm-link-row{display:flex;justify-content:space-between;align-items:center;gap:6px;min-width:0}.crm-link-title strong{font-size:14px;color:#315238}.crm-link-row{font-size:12px}.crm-link-row span{color:#5d6e60}.crm-link-row b{text-align:right;word-break:normal;overflow-wrap:anywhere;font-size:12px;color:#315238}.crm-link-card small{font-size:12px;line-height:1.3;color:#637265}.crm-link-card .crm-link-refresh{height:30px;width:30px;min-width:30px;padding:0;background:#eef4ec;color:#315238;border:1px solid #d4e1d2;border-radius:8px}.crm-link-card .crm-link-open{min-height:36px;padding:7px;width:100%;background:#315c3b;color:white;border:0;border-radius:8px;font-size:12px;font-weight:700}.crm-link-refresh:disabled{opacity:.5}
</style>
