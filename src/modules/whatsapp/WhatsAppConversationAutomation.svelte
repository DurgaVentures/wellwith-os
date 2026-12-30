<script lang="ts">
 import {onMount} from 'svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Mode='running'|'paused'|'stopped'|'invalid';
 type Flow={kind:string;stage:string;pending:boolean;status:string};
 type Status={mode:Mode;revision:number;flow?:Flow|null};
 let {conversationId,actorUid,online,chooseTemplate}:{conversationId:string;actorUid:string;online:boolean;chooseTemplate:()=>void}=$props();
 let control=$state<Status|null>(null),busy=$state(false),error=$state(''),confirmStop=$state(false),alive=false;
 let pending=$state<{action:'pause'|'resume'|'stop';conversationId:string;expectedRevision:number;requestId:string}|null>(null);
 const current=()=>alive&&online&&auth?.currentUser?.uid===actorUid&&!!functions&&!!actorUid;
 const valid=(v:unknown):v is Status=>!!v&&typeof v==='object'&&['running','paused','stopped','invalid'].includes(String((v as Status).mode))&&Number.isSafeInteger((v as Status).revision);
 async function refresh(){
  if(!current()||busy)return;busy=true;error='';
  try{const r=await httpsCallable(functions!,'manageWhatsAppConversationAutomation')({action:'status',conversationId});if(!current())return;if(!valid(r.data))throw Error('Automation status unavailable.');control=r.data; }
  catch{if(current()){control=null;error='Automation status unavailable for this conversation. Review with your manager.';}}finally{if(alive)busy=false;}
 }
 async function change(action:'pause'|'resume'|'stop'){
  if(!current()||busy||!control||control.mode==='invalid')return;
  if(pending&&pending.action!==action)return;
  const request=pending??{action,conversationId,expectedRevision:control.revision,requestId:crypto.randomUUID()};pending=request;busy=true;error='';confirmStop=false;
  try{const r=await httpsCallable(functions!,'manageWhatsAppConversationAutomation')(request);if(!current())return;if(!valid(r.data))throw Error('Control outcome unavailable.');pending=null;control=r.data;}
  catch(e){if(current()){const code=String((e as {code?:unknown})?.code??'');if(['functions/permission-denied','functions/invalid-argument','functions/failed-precondition','functions/already-exists'].includes(code)){pending=null;control=null;error='Control changed or access unavailable. Refresh before making another change.';}else error='Control outcome uncertain. Retry the same action; do not start another.';}}
  finally{if(alive)busy=false;}if(!pending&&current()&&control)await refresh();
 }
 onMount(()=>{alive=true;void refresh();return()=>{alive=false;};});
</script>
<div class="automation-panel">
 {#if control}<div class="status"><b>{control.mode==='running'?'Automation allowed':control.mode==='paused'?'Automation paused':control.mode==='stopped'?'Flow stopped':'Review required'}</b><small>{online?'Conversation only':'Offline · last checked'}</small></div>
  {#if control.flow}<small>Observed {control.flow.kind==='prepaid_order'?'order':control.flow.kind==='welcome'?'welcome':'review'} flow · {control.flow.stage.replaceAll('_',' ')}{control.flow.pending?' · queued':control.flow.status==='held'?' · held':''}</small>{:else}<small>No active welcome/order flow confirmed.</small>{/if}
  {#if control.mode!=='invalid'}<div class="actions">{#if pending}<button type="button" disabled={busy||!online} onclick={()=>pending&&void change(pending.action)}>Retry {pending.action}</button>{:else if control.mode==='running'}<button type="button" disabled={busy||!online} onclick={()=>void change('pause')}>Pause</button><button type="button" disabled={busy||!online} onclick={()=>confirmStop=true}>Stop Flow</button>{:else}<button type="button" disabled={busy||!online} onclick={()=>void change('resume')}>Resume</button>{#if control.mode==='paused'}<button type="button" disabled={busy||!online} onclick={()=>confirmStop=true}>Stop Flow</button>{/if}{/if}</div>{/if}
  {#if confirmStop}<div class="confirm"><small>Stop the current flow? Pending automatic work won't restart. Already submitted messages cannot be recalled.</small><button type="button" disabled={busy||!online} onclick={()=>void change('stop')}>Confirm stop</button><button type="button" onclick={()=>confirmStop=false}>Cancel</button></div>{/if}
  <small>Pause holds automatic replies and service updates. Resume does not replay old work. Already submitted messages cannot be recalled. Staff can still explicitly send approved messages. Payment capture is not interrupted.</small>
 {:else if busy}<small role="status">Checking automation…</small>{/if}
 {#if error}<small role="alert">{error}</small>{/if}
 <button type="button" disabled={!online||busy||!!pending} onclick={()=>void refresh()}>Refresh automation status</button>
 <button type="button" disabled={!online} onclick={chooseTemplate}>Choose approved template</button>
 <small>Review before sending. Private staff follow-up scheduling is separate.</small>
</div>
<style>
 .automation-panel{display:grid;gap:7px;font-size:12px;min-width:0}.status{display:flex;justify-content:space-between;align-items:center;gap:6px;background:#edf5eb;padding:8px;border-radius:8px}.status b{font-size:13px;color:#315b3a}.actions{display:flex;gap:6px;flex-wrap:wrap}.actions button{flex:1;min-height:40px}.confirm{display:grid;gap:7px;padding:8px;background:#fff5e7;border:1px solid #e7ceac;border-radius:8px}.automation-panel button{border:1px solid #d7e3d7;background:#f7faf6;color:#315b3a;border-radius:8px;padding:6px 8px;font-weight:650;min-height:36px}.automation-panel button:disabled{opacity:.5}.automation-panel small{font-size:11px;line-height:1.4;color:#617063}
</style>
