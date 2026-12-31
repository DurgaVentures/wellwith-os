<script lang="ts">
 import {onDestroy} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Status={status:string;lineVerified:boolean;ready:boolean;releaseEnabled:boolean;ownerPilotEnabled?:boolean};
 let {actorUid,disabled=false,onStatus,onBusy}:{actorUid:string;disabled?:boolean;onStatus?:(v:Status|null)=>void;onBusy?:(v:boolean)=>void}=$props();
 let status=$state<Status|null>(null),busy=$state(false),error=$state(false);let generation=0;
 onDestroy(()=>{generation++;onBusy?.(false);});
 async function check(){
  if(disabled||busy||!functions||!actorUid||auth?.currentUser?.uid!==actorUid)return;
  const g=generation,u=actorUid;const current=()=>g===generation&&u===actorUid&&auth?.currentUser?.uid===u;
  busy=true;error=false;status=null;onStatus?.(null);onBusy?.(true);
  try{
   const r=(await httpsCallable(functions,'manageWhatsAppBroadcastCentre',{timeout:550000})({action:'marketingTransportStatus'})).data as Partial<Status>;
   if(current()){status={status:typeof r?.status==='string'?r.status:'UNKNOWN',lineVerified:r?.lineVerified===true,ready:r?.ready===true,releaseEnabled:r?.releaseEnabled===true,ownerPilotEnabled:r?.ownerPilotEnabled===true};onStatus?.(status);}
  }catch{if(current())error=true;}
  finally{if(current()){busy=false;onBusy?.(false);}}
 }
</script>
<div class="mm-readiness">
 <button disabled={disabled||busy} onclick={()=>void check()}>{busy?'Checking Meta onboarding…':'Check Meta onboarding'}</button>
 {#if status}
  <p role="status">Meta status: {status.status.replaceAll('_',' ')}.</p>
  <p>Configured business line: {status.lineVerified?'Verified':'Not verified'}.</p>
  <p>{status.releaseEnabled?(status.ready?'Ready for an eligible new list campaign.':'Not ready for this business line.'):status.ownerPilotEnabled?'Bulk Marketing Messages sending is OFF. The Super Admin own-number test is available in Broadcast Centre.':'OS Marketing Messages sending is OFF pending reviewed release.'}</p>
 {:else if error}<p role="alert">Meta readiness could not be verified. Retry the check. No message was sent.</p>{/if}
</div>
<style>
 .mm-readiness{display:grid;gap:.35rem;min-width:0}.mm-readiness p{margin:0;overflow-wrap:anywhere}.mm-readiness button{min-height:44px;max-width:100%;white-space:normal;border:1px solid #a8bfba;border-radius:.5rem;padding:.5rem;background:white;color:#17635c;font-weight:600}.mm-readiness button:disabled{opacity:.5}
</style>
