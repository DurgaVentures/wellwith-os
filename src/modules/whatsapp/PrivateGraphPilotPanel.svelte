<script lang="ts">
 import {onMount} from 'svelte';
 import {onAuthStateChanged} from 'firebase/auth';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Row=Record<string,any>;
 let {actorUid,role,graphId,version}:{actorUid:string;role:string;graphId:string;version:number}=$props();
 let open=$state(false),busy=$state(false),status=$state<Row|null>(null),review=$state<Row|null>(null),pending=$state<Row|null>(null),confirmed=$state(false),notice=$state('');
 let mounted=false,generation=0;
 const key=()=> 'ww-private-graph-pilot-v1:'+actorUid+':'+graphId+':'+version;
 const live=()=>mounted&&role==='super_admin'&&auth?.currentUser?.uid===actorUid;
 const current=(g:number)=>live()&&generation===g;
 const reset=()=>{generation++;open=false;busy=false;status=null;review=null;pending=null;confirmed=false;notice='';};
 const states=['not_armed','issuing','accepted','claimed','reply_sending','complete','held','uncertain','paused','expired','superseded_review_required','not_reserved'];
 const validStatus=(v:any)=>v&&v.executionScope==='one_verified_owner'&&typeof v.runtimeReleaseEnabled==='boolean'&&states.includes(v.state)&&(v.ownerPhoneLast4===null||v.ownerPhoneLast4===undefined||typeof v.ownerPhoneLast4==='string'&&/^\d{4}$/.test(v.ownerPhoneLast4));
 const exactReview=(v:any)=>v&&v.state==='review'&&v.runtimeReleaseEnabled===true&&v.executionScope==='one_verified_owner'&&v.graphId===graphId&&v.version===version&&typeof v.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(v.reviewToken)&&Number.isSafeInteger(v.expiresAtMs)&&v.expiresAtMs>Date.now()&&typeof v.ownerPhoneLast4==='string'&&/^\d{4}$/.test(v.ownerPhoneLast4)&&typeof v.templateName==='string'&&typeof v.body==='string'&&v.body.length<=1024&&Array.isArray(v.branches)&&v.branches.length>=1&&v.branches.length<=3&&v.branches.every((b:any)=>typeof b?.label==='string'&&typeof b.reply==='string'&&b.reply.length<=1024);
 async function rpc(input:Row){const service=functions;if(!live()||!service)throw Error('Private test unavailable.');return (await httpsCallable(service,'manageWhatsAppPrivateGraphPilot')(input)).data as Row;}
 onMount(()=>{mounted=true;const service=auth;const unsub=service?onAuthStateChanged(service,user=>{if(user?.uid!==actorUid)reset();}):()=>{};return()=>{mounted=false;generation++;unsub();};});
 $effect(()=>{actorUid;role;graphId;version;if(role!=='super_admin'||auth?.currentUser?.uid!==actorUid)reset();});
 function restore(){
  try{const p=JSON.parse(sessionStorage.getItem(key())??'null');if(p?.uid===actorUid&&p.graphId===graphId&&p.version===version&&p.input?.requestId&&['send','pause'].includes(p.input.action))pending=p;}catch{/* no valid recovery marker */}
 }
 async function refresh(){if(!live()||busy)return;const g=++generation;busy=true;notice='';try{const data=await rpc({action:'status'});if(!current(g))return;if(!validStatus(data))throw Error('Status review required');status=data;}catch{if(current(g)){status=null;notice='Private test status unavailable. Refresh before continuing.';}}finally{if(current(g))busy=false;}}
 async function toggle(){if(!live())return;open=!open;if(open){restore();await refresh();}else{generation++;busy=false;status=null;review=null;confirmed=false;}}
 async function startReview(){if(!live()||busy||pending||!status?.runtimeReleaseEnabled)return;const g=++generation;busy=true;review=null;confirmed=false;notice='';try{const data=await rpc({action:'review',graphId,version,requestId:crypto.randomUUID()});if(!current(g))return;if(!exactReview(data))throw Error('Review changed');review=data;}catch{if(current(g))notice='Review unavailable. Check the published static reply graph, approved source template and fresh verified owner conversation.';}finally{if(current(g))busy=false;}}
 async function mutate(input:Row,existing=false){
  if(!live()||busy)return;const marker={uid:actorUid,graphId,version,input};
  if(!existing){if(pending)return;try{sessionStorage.setItem(key(),JSON.stringify(marker));pending=marker;}catch{notice='Could not save recovery marker. Nothing sent.';return;}}
  else if(!pending||JSON.stringify(pending)!==JSON.stringify(marker))return;
  const g=++generation;busy=true;notice='';try{const data=await rpc(input);if(!current(g))return;if(!validStatus(data))throw Error('Review required');status=data;review=null;confirmed=false;sessionStorage.removeItem(key());pending=null;notice=input.action==='pause'?'Future private replies paused. An already in-flight send may finish.':data.state==='accepted'?'Test template accepted. Tap one button on your verified WhatsApp.':data.state==='uncertain'||data.state==='issuing'?'Outcome not confirmed. Do not resend; refresh status.':'Private test request recorded. Refresh status for the latest result.';}
  catch(e:any){if(current(g)){review=null;confirmed=false;notice='Outcome not verified. Refresh status or recover the exact request; do not start a new test.';}}
  finally{if(current(g))busy=false;}
 }
 async function recover(){
  if(!live()||busy||!pending)return;const g=++generation;busy=true;notice='';try{const data=await rpc({action:'recover',requestId:pending.input.requestId});if(!current(g))return;if(!validStatus(data))throw Error('Recovery review required');status=data;sessionStorage.removeItem(key());pending=null;review=null;confirmed=false;notice=data.state==='not_reserved'?'No reservation found. Refresh and review again; the server still prevents a duplicate version.':'Exact request recovered. No new send was attempted.';}catch{if(current(g))notice='Recovery unavailable. No new send was attempted.';}finally{if(current(g))busy=false;}
 }
 function sendTest(){if(!review||!confirmed||review.expiresAtMs<=Date.now()||pending||busy)return;void mutate({action:'send',graphId,version,requestId:crypto.randomUUID(),reviewToken:review.reviewToken,confirmed:true});}
 const stateLabels:Record<string,string>={not_armed:'Not started',issuing:'Sending test template',accepted:'Test template accepted',claimed:'Button claimed',reply_sending:'Reply in flight',complete:'One reply completed',held:'Held for review',uncertain:'Outcome uncertain · do not resend',paused:'Paused',expired:'Expired',superseded_review_required:'Previous test superseded · review required',not_reserved:'No reservation found'};
 const alreadyVersion=$derived(!!status&&status.graphId===graphId&&status.version===version&&status.state!=='not_armed');
 const canPause=$derived(!!status&&status.graphId===graphId&&status.version===version&&!['not_armed','paused','complete','expired','superseded_review_required'].includes(status.state));
</script>
<section class="private-pilot" aria-label="Private graph test">
 <button type="button" class="opener" aria-expanded={open} onclick={toggle}>{open?'Hide private test':'Test on my verified WhatsApp'}</button>
 {#if open}
  <p>One test template and one static button reply to your verified Super Admin number. Customer automation, tags, CRM, orders and payments remain OFF.</p>
  <div class="pilot-status"><strong>{status?stateLabels[status.state]:'Status not verified'}</strong>{#if status?.ownerPhoneLast4}<small>Verified mobile ····{status.ownerPhoneLast4}</small>{/if}<button type="button" onclick={refresh} disabled={busy}>Refresh</button></div>
  {#if status?.runtimeReleaseEnabled===false}<small>Private test release is OFF. No message can be sent.</small>{/if}
  {#if pending}<p role="status">A prior exact request needs recovery. <button type="button" disabled={busy} onclick={recover}>Recover exact request</button></p>{/if}
  {#if status?.runtimeReleaseEnabled&&!pending}<div class="pilot-actions"><button type="button" disabled={busy||alreadyVersion} onclick={startReview}>Review private test</button>{#if canPause}<button type="button" disabled={busy} onclick={()=>mutate({action:'pause',requestId:crypto.randomUUID()})}>Pause future replies</button>{/if}</div>{/if}
  {#if alreadyVersion}<small>This immutable version has a private test record; publish a new reviewed version for another test.</small>{/if}
  {#if review}<div class="pilot-review"><strong>{review.templateName} · ····{review.ownerPhoneLast4}</strong><p>{review.body}</p>{#each review.branches as branch}<small>{branch.label} → {branch.reply}</small>{/each}<label><input type="checkbox" bind:checked={confirmed}/><span>I authorize this one private template and automatic static reply to my verified number.</span></label><button class="primary" type="button" disabled={!confirmed||busy||!!pending} onclick={sendTest}>Send one private test template</button></div>{/if}
  {#if notice}<p role="status">{notice}</p>{/if}
 {/if}
</section>
<style>
 .private-pilot{display:grid;gap:7px;min-width:0;border:1px solid #d9e5da;border-radius:10px;padding:8px;background:#fbfdfb}.private-pilot button{min-height:44px;border:1px solid #c2d5c6;border-radius:8px;background:white;color:#254b31;padding:6px 9px;font-size:12px;font-weight:700;white-space:normal}.private-pilot button:disabled{opacity:.55}.private-pilot .opener{text-align:left}.private-pilot p{margin:0;font-size:12px;line-height:1.4;white-space:pre-line;overflow-wrap:anywhere}.private-pilot small{font-size:11px;color:#486452;overflow-wrap:anywhere}.pilot-status,.pilot-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.pilot-status strong{font-size:13px;flex:1 1 auto}.pilot-actions button{flex:1 1 120px}.pilot-review{display:grid;gap:6px;border-top:1px solid #d9e5da;padding-top:6px}.pilot-review label{display:flex;align-items:flex-start;gap:7px;font-size:12px;line-height:1.4}.pilot-review input{width:20px;height:20px;flex:0 0 20px}.private-pilot button.primary{background:#214d34;color:white}
</style>
