<script lang="ts">
 import {onMount} from 'svelte';
 import OwnerKeywordPilotControl from './OwnerKeywordPilotControl.svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 type Row=Record<string,any>;
 let {actorUid,draftId,draftRevision,savedExact,requireConsent,keyword}:{actorUid:string;draftId:string;draftRevision:number;savedExact:boolean;requireConsent:boolean;keyword:string}=$props();
 let mounted=false,busy=$state(false),status=$state<Row|null>(null),review=$state<Row|null>(null),pending=$state<Row|null>(null),notice=$state('');
 let generation=0;
 async function rpc(input:Row){const service=functions;if(!service||!actorUid||auth?.currentUser?.uid!==actorUid||!mounted)throw Error('Authenticated workflow service unavailable.');return httpsCallable(service,'manageWhatsAppLinearWorkflow')(input);}
 const key=()=> 'ww-linear-publication-v1:'+actorUid;
 const current=(g:number)=>mounted&&generation===g&&!!actorUid&&auth?.currentUser?.uid===actorUid;
 const clone=(v:Row)=>JSON.parse(JSON.stringify(v));
 const same=(a:Row,b:Row)=>JSON.stringify(a)===JSON.stringify(b);
 const exactStatus=(v:Row)=>v&&v.executionEnabled===false&&v.activationRequired===true&&Number.isSafeInteger(v.version)&&Number.isSafeInteger(v.epoch)&&['unpublished','published_configuration','paused'].includes(v.state);
 const matches=$derived(status?.draftId===draftId);
 const label=$derived(status?.state==='published_configuration'?'Published configuration':status?.state==='paused'?'Paused configuration':'Not published');
 onMount(()=>{mounted=true;try{const raw=sessionStorage.getItem(key());if(raw&&raw.length<12000){const p=JSON.parse(raw);if(p.uid===actorUid&&p.input?.requestId&&['review','publish','pause'].includes(p.input.action))pending=p;}}catch{/* no usable recovery */}void refresh();return()=>{mounted=false;generation++;};});
 async function read(g:number){const v=(await rpc({action:'status'})).data as Row;if(!current(g))return null;if(!exactStatus(v))throw Error('Unverified response');return v;}
 async function refresh(){if(!mounted||busy||!actorUid||auth?.currentUser?.uid!==actorUid)return;const g=++generation;busy=true;review=null;notice='';try{status=await read(g);}catch{if(current(g)){status=null;notice='Could not verify publication status.';}}finally{if(current(g))busy=false;}}
 function clear(p:Row){const value=sessionStorage.getItem(key());if(!value||!same(JSON.parse(value),p))throw Error('Recovery marker changed');sessionStorage.removeItem(key());pending=null;}
 async function submit(input:Row,replay=false){
  if(!mounted||busy||!actorUid||auth?.currentUser?.uid!==actorUid)return;
  if(!functions){notice='Workflow service unavailable; nothing sent.';return;}
  const p={uid:actorUid,input:clone(input)};
  if(replay){if(!pending||!same(pending,p))return;}else{if(pending)return;try{sessionStorage.setItem(key(),JSON.stringify(p));pending=p;}catch{notice='Could not preserve recovery; no request sent.';return;}}
  const g=++generation;busy=true;notice='';let applied=false;
  try{const data=(await rpc(input)).data as Row;if(!current(g))return;if(!exactStatus(data))throw Error('Unverified response');applied=true;
   const latest=await read(g);if(!current(g)||!latest)return;status=latest;
   if(input.action==='review'&&latest.version===data.version&&data.reviewedDraftId===draftId&&data.reviewedDraftRevision===draftRevision&&typeof data.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(data.reviewToken)&&data.expiresAtMs>Date.now())review=data;else review=null;
   clear(p);notice=input.action==='publish'?'Configuration published. No messages sent.':input.action==='pause'?'Configuration paused.':review?'Saved workflow reviewed.':'Review changed or expired.';
  }catch(e:any){if(current(g)){review=null;const code=String(e?.code??'');if(!replay&&!applied&&['functions/failed-precondition','functions/permission-denied','functions/invalid-argument','functions/unauthenticated'].includes(code)){try{clear(p);}catch{}status=null;notice='Review held. Save the exact supported draft and refresh.';}else notice='Outcome not verified. Retry the exact request.';}}finally{if(current(g))busy=false;}
 }
 function start(action:string){
  if(!status||busy||pending)return;
  const input:Row={action,requestId:crypto.randomUUID(),expectedVersion:status.version};
  if(action==='review'){if(!savedExact||requireConsent||status.state==='published_configuration')return;input.draftId=draftId;input.draftRevision=draftRevision;}
  if(action==='publish'){if(!savedExact||requireConsent||!review||review.reviewedDraftId!==draftId||review.reviewedDraftRevision!==draftRevision||review.version!==status.version||review.expiresAtMs<=Date.now()||!window.confirm('Publish this exact solicited service reply configuration? Live runtime is unavailable; this will not send messages.'))return;input.reviewToken=review.reviewToken;input.confirmedServiceReply=true;}
  if(action==='pause'&&(!matches||status.state!=='published_configuration'||!window.confirm('Pause this configuration? The published version is retained.')))return;
  void submit(input);
 }
</script>
<section class="linear-panel" aria-label="Linear workflow publication">
 <div class="head"><div><small>KEYWORD AUTOMATION · CUSTOMER-WIDE OFF</small><strong>{status?label:'Check publication'}</strong>{#if status}<small>Version {status.version}{matches?' · saved revision '+status.draftRevision:''}</small>{/if}</div><button type="button" disabled={busy} onclick={refresh}>Refresh</button></div>
 <p>Publish the saved reply and optional tag as a configuration. Customer-wide replies remain OFF. A separate controlled owner test is required.</p>
 {#if requireConsent}<small>Recorded service consent is not verified by this runtime. Keep this workflow in preview; existing consent is not changed.</small>{/if}
 {#if !savedExact}<small>Save the exact current workflow before reviewing it.</small>{/if}
 {#if pending}<p role="status">A prior request needs recovery. <button type="button" disabled={busy} onclick={()=>submit(pending!.input,true)}>Retry exact request</button></p>{/if}
 {#if status&&!pending}<div class="actions">
  {#if status.state==='published_configuration'}{#if matches}<button type="button" disabled={busy} onclick={()=>start('pause')}>Pause configuration</button>{:else}<small>Another saved keyword workflow is published. Open that workflow to pause it.</small>{/if}
  {:else}<button type="button" disabled={busy||!savedExact||requireConsent} onclick={()=>start('review')}>Review saved workflow</button>{/if}
  {#if review&&savedExact&&review.reviewedDraftId===draftId&&review.reviewedDraftRevision===draftRevision}<button class="primary" type="button" disabled={busy} onclick={()=>start('publish')}>Publish configuration (does not activate)</button>{/if}
 </div>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
 {#if status?.state==='published_configuration'&&matches}{#key actorUid+':'+status.version}<OwnerKeywordPilotControl {actorUid} version={status.version} publishedExact={savedExact&&status.draftRevision===draftRevision} {keyword}/>{/key}{/if}
</section>
<style>.linear-panel{display:grid;gap:8px;padding:12px;border:1px solid #d9e7db;background:#f5f9f5;border-radius:12px;min-width:0}.head,.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.head{justify-content:space-between}.head>div{display:grid;gap:3px;min-width:0}.linear-panel small,.linear-panel p{font-size:12px;color:#405c47;line-height:1.35;margin:0}.head small{font-size:10px}.linear-panel button{min-height:44px;padding:7px 10px;border-radius:9px;border:1px solid #bfd3c3;background:white;color:#254b31;font-size:12px;font-weight:750;white-space:normal}.linear-panel button.primary{background:#285e3d;color:white}.linear-panel button:disabled{opacity:.5}.actions button{flex:1 1 140px}
 .linear-panel{padding:9px;background:#fff;border-color:#c9dbce;gap:6px}.head{padding:7px 8px;border-radius:8px;background:#eef5ef}.head strong{font-size:14px;color:#234c35}.head small{font-size:10px}.linear-panel p,.linear-panel small{font-size:11px;line-height:1.4}.linear-panel button.primary{background:#214d34}.actions{gap:5px}.linear-panel button{min-height:44px}
</style>
