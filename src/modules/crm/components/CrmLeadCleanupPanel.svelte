<script lang="ts">
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../../services/firebase/client';
 type Preview={state:'preview';counts:Record<string,number>;whatsapp:number;other:number;protected:number;eligible:number;scopeMatches:boolean;digest:string};
 type Run={state:'running'|'complete';counts:Record<string,number>;whatsapp:number;other:number;protected:number;eligible:number;processed:number;archived:number;held:number;changed:number;verified?:boolean;backups?:number;whatsappNow?:number;remainingNonWhatsapp?:number;totalNow?:number};
 let {uid,role,onComplete}:{uid:string;role:string;onComplete:()=>void|Promise<void>}=$props();
 let data=$state<Preview|Run|null>(null),busy=$state(false),error=$state(''),confirm=$state(false),open=$state(false);
 async function rpc(action:string,digest?:string){if(!functions||role!=='super_admin'||!uid||auth?.currentUser?.uid!==uid)throw Error('Sign in as Super Admin.');const actor=uid;const result=await httpsCallable(functions,'correctCrmLeadRecords',{timeout:120000})({action,...(digest?{digest}:{})});if(uid!==actor||auth?.currentUser?.uid!==actor)throw Error('Account changed.');return result.data as Preview|Run;}
 function failure(){error='Cleanup request was not confirmed. Refresh the preview or resume the existing run. No unconfirmed batch is repeated blindly.';}
 async function preview(){if(busy)return;busy=true;error='';confirm=false;try{data=await rpc('cleanupPreview');if(data.state==='complete')data=await rpc('cleanupVerify');}catch{failure();}finally{busy=false;}}
 async function startOrResume(){if(busy||!data||data.state==='complete')return;if(data.state==='preview'&&(!data.scopeMatches||!confirm))return;busy=true;error='';const actor=uid;try{if(data.state==='preview')data=await rpc('cleanupStart',data.digest);while(data.state==='running'&&uid===actor&&auth?.currentUser?.uid===actor&&role==='super_admin'){data=await rpc('cleanupBatch');}if(data.state==='complete'){data=await rpc('cleanupVerify');await onComplete();}}catch{failure();}finally{busy=false;confirm=false;}}
 $effect(()=>{uid;role;open=false;data=null;error='';confirm=false;});
</script>
<section class="cleanup-panel" aria-label="WhatsApp-only lead cleanup">
 <div class="head"><div><h3>WhatsApp-only lead cleanup</h3><p>One-time Super Admin cleanup of reviewed store and exhibition lead records.</p></div><button type="button" class="secondary" onclick={()=>{open=!open;if(open&&!data)void preview();}} disabled={busy}>{open?'Hide':'Review cleanup'}</button></div>
 {#if open}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  {#if busy}<p role="status">{data?.state==='running'?`Archiving leads · ${data.processed} / ${data.eligible}`:'Checking protected lead records…'}</p>{/if}
  {#if data}
   <div class="metrics"><div><small>WhatsApp leads retained</small><strong>{data.state==='preview'?data.whatsapp:data.whatsappNow??data.whatsapp}</strong></div><div><small>Eligible to archive</small><strong>{data.eligible}</strong></div><div><small>Protected WhatsApp-linked</small><strong>{data.protected+(data.state==='preview'?0:data.held)}</strong></div>{#if data.state!=='preview'}<div><small>Archived and removed</small><strong>{data.archived}</strong></div>{/if}</div>
   {#if data.state==='preview'}
    <p>Only the reviewed store and exhibition sources are eligible. The exact lead document is backed up before removal; invoices, customer cards and lead history are not deleted.</p>
    <ul>{#each Object.entries(data.counts) as [source,count]}<li>{source}: {count}</li>{/each}</ul>
    {#if !data.scopeMatches}<p class="error" role="alert">Live source counts differ from the approved cleanup. No records can be removed with this preview.</p>{:else}
     <label class="confirm"><input type="checkbox" bind:checked={confirm} disabled={busy}/> I confirm the archive and removal of {data.eligible} reviewed leads.</label>
     <button class="primary" type="button" disabled={!confirm||busy} onclick={()=>void startOrResume()}>Archive and remove reviewed leads</button>
    {/if}
   {:else if data.state==='running'}
    <progress value={data.processed} max={Math.max(1,data.eligible)}></progress><p>{data.processed} of {data.eligible} reviewed records processed. Changed records: {data.changed}.</p><button class="primary" type="button" disabled={busy} onclick={()=>void startOrResume()}>Resume cleanup</button>
   {:else}
    <p role="status">{data.verified===true?'Cleanup verified.':data.verified===false?'Cleanup completed but needs verification review.':'Cleanup processed; refresh to verify.'} {data.backups??data.archived} recoverable archived records; {data.remainingNonWhatsapp??(data.protected+data.held+data.changed)} non-WhatsApp records remain for review.</p>
   {/if}
  {/if}
  <button class="secondary" type="button" disabled={busy} onclick={()=>void preview()}>Refresh cleanup status</button>
 {/if}
</section>
<style>
 .cleanup-panel{border:1px solid var(--border,#d7dedb);border-radius:12px;padding:12px 14px;margin:12px 0;background:var(--surface,#fff);color:var(--text,#16221e)}.head{display:flex;justify-content:space-between;align-items:center;gap:12px}.head h3{font-size:15px;margin:0 0 4px}.cleanup-panel p{font-size:12px;line-height:1.5;margin:8px 0}.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(125px,1fr));gap:8px;margin:12px 0}.metrics div{border:1px solid var(--border,#d7dedb);border-radius:8px;padding:8px;display:grid;gap:3px}.metrics small{font-size:11px}.metrics strong{font-size:20px}.confirm{display:flex;align-items:start;gap:8px;font-size:13px;margin:12px 0}.error{color:#b42318}progress{width:100%;height:10px}ul{font-size:12px;margin:8px 0;padding-left:20px}.primary,.secondary{margin:4px 6px 4px 0;white-space:normal;min-height:36px}.cleanup-panel button{cursor:pointer}.cleanup-panel button:disabled{cursor:not-allowed;opacity:.55}@media(max-width:520px){.head{align-items:flex-start;flex-direction:column}.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
