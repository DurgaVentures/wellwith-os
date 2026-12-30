<script lang="ts">
 import {onMount} from 'svelte';
 import PrivateGraphPilotPanel from './PrivateGraphPilotPanel.svelte';
 import {httpsCallable} from 'firebase/functions';
 import {auth,functions} from '../../services/firebase/client';
 import {validateGraphDraft} from '../../../functions/src/whatsapp/workflowGraphModel';
 type Row=Record<string,any>;
 let {actorUid,role,graph,valid,onLoad,onSaved}:{actorUid:string;role:string;graph:Row;valid:boolean;onLoad:(draft:Row)=>void;onSaved:(draft:Row)=>void}=$props();
 let mounted=false,busy=$state(false),status=$state<Row|null>(null),list=$state<Row[]>([]),more=$state(false),review=$state<Row|null>(null),pending=$state<Row|null>(null),notice=$state(''),selected=$state('');
 let generation=0,loadedRevision=-1,loadedGraphId='';
 async function rpc(input:Row){const service=functions;if(!service||!actorUid||auth?.currentUser?.uid!==actorUid||!mounted)throw Error('Authenticated workflow service unavailable.');return httpsCallable(service,'manageWhatsAppGraphConfigurations')(input);}
 const key=()=> 'ww-graph-config-pending-v1:'+actorUid;
 const live=()=>mounted&&!!actorUid&&auth?.currentUser?.uid===actorUid&&['owner','super_admin'].includes(role);
 const clone=(x:Row)=>JSON.parse(JSON.stringify(x));
 const canonical=(x:any):string=>x===null||typeof x!=='object'?JSON.stringify(x):Array.isArray(x)?'['+x.map(canonical).join(',')+']':'{'+Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+canonical(x[k])).join(',')+'}';
 const exactDraft=$derived(!!status?.draft&&canonical(status.draft)===canonical(graph));
 const label=$derived(status?.state==='published_configuration'?'Published configuration':status?.state==='paused'?'Paused configuration':'Draft');
 const validState=(x:any)=>x&&x.executionEnabled===false&&x.customerEnrollmentEnabled===false&&Number.isSafeInteger(x.revision)&&Number.isSafeInteger(x.publicationVersion)&&Number.isSafeInteger(x.epoch)&&['draft','paused','published_configuration'].includes(x.state)&&(x.draft===null||validateGraphDraft(x.draft,role).ok);
 const current=(g:number)=>live()&&generation===g;
 onMount(()=>{mounted=true;try{const raw=sessionStorage.getItem(key());if(raw&&raw.length<100000){const p=JSON.parse(raw);if(p?.uid===actorUid&&p.input?.requestId&&['save','review','publish','pause'].includes(p.input.action))pending=p;}}catch{/* invalid storage */}void refresh();return()=>{mounted=false;generation++;};});
 async function fetchStatus(id:string,g:number){const res=await rpc({action:'status',graphId:id}),data=res.data as Row;if(!current(g))return null;if(!validState(data)||data.draft&&data.draft.id!==id)throw Error('Invalid status');return data;}
 async function fetchList(g:number){const res=await rpc({action:'list'}),data=res.data as Row;if(!current(g))return;if(data.executionEnabled!==false||!Array.isArray(data.configurations)||data.configurations.length>50)throw Error('Invalid list');list=data.configurations;more=data.hasMore===true;}
 async function refresh(){if(!live()||busy)return;const g=++generation,id=graph.id;busy=true;notice='';review=null;status=null;try{await fetchList(g);const data=await fetchStatus(id,g);if(current(g)&&graph.id===id){status=data;if(data?.draft&&canonical(data.draft)===canonical(graph)){loadedRevision=data.revision;loadedGraphId=id;}}}catch{if(current(g))notice='Could not verify server status. Refresh before making changes.';}finally{if(current(g))busy=false;}}
 async function loadSelected(){if(!live()||busy||pending||!selected)return;const id=selected;if(id!==graph.id&&graph.nodes.length&&!window.confirm('Open the selected saved journey? Unsaved local edits will be replaced.'))return;const g=++generation;busy=true;review=null;notice='';try{const data=await fetchStatus(id,g);if(current(g)&&data?.draft){onLoad(clone(data.draft));status=data;loadedRevision=data.revision;loadedGraphId=id;notice='Loaded the saved configuration.';}}catch{if(current(g))notice='Could not load this configuration.';}finally{if(current(g))busy=false;}}
 function clearPending(p:Row){const raw=sessionStorage.getItem(key());if(!raw||canonical(JSON.parse(raw))!==canonical(p))throw Error('Recovery marker changed');sessionStorage.removeItem(key());pending=null;}
 async function send(input:Row,existing=false){
  if(!live()||busy)return;
  if(!functions){notice='Workflow service unavailable; nothing sent.';return;}
  const p={uid:actorUid,input:clone(input)};
  if(!existing){if(pending)return;try{sessionStorage.setItem(key(),JSON.stringify(p));pending=p;}catch{notice='Could not save recovery marker; nothing sent.';return;}}
  else if(!pending||canonical(pending)!==canonical(p)){notice='Recovery marker changed. Refresh safely.';return;}
  const g=++generation;busy=true;notice='';let applied=false;
  try{
   const res=await rpc(input),data=res.data as Row;if(!current(g))return;
   if(!validState(data)||data.draft&&data.draft.id!==input.graphId)throw Error('Invalid response');
   applied=true;
   const latest=await fetchStatus(input.graphId,g);if(!current(g)||!latest)return;
   if(input.action==='review'&&latest.revision===data.revision&&typeof data.reviewToken==='string'&&/^[a-f0-9]{64}$/.test(data.reviewToken)&&Number.isSafeInteger(data.expiresAtMs)&&data.expiresAtMs>Date.now())review=data;else review=null;
   if(input.action==='save'&&latest.draft&&canonical(latest.draft)===canonical(input.draft)&&canonical(graph)===canonical(input.draft))onSaved(clone(input.draft));
   if(graph.id===input.graphId){status=latest;if(latest.draft&&canonical(latest.draft)===canonical(graph)){loadedRevision=latest.revision;loadedGraphId=graph.id;}}
   clearPending(p);notice=input.action==='publish'?'Configuration published. Live automation remains OFF.':input.action==='pause'?'Configuration paused.':input.action==='review'?(review?'Reviewed. Confirm configuration publication below.':'Review expired or changed. Review again.'):'Server draft saved.';
   await fetchList(g);
  }catch(e:any){if(current(g)){review=null;const code=String(e?.code??'');
   if(!existing&&!applied&&['functions/failed-precondition','functions/permission-denied','functions/unauthenticated','functions/invalid-argument'].includes(code)){try{clearPending(p);}catch{}status=null;notice='Request held or changed. Refresh status before trying again.';}
   else notice=applied?'Server response confirmed; readback or local recovery incomplete. Retry the same request.':'Outcome not verified. Retry this exact request; do not start a new one.';
  }}finally{if(current(g))busy=false;}
 }
 function start(action:string){if(!status||!live()||busy||pending)return;const input:Row={action,graphId:graph.id,requestId:crypto.randomUUID(),expectedRevision:status.revision};if(action==='save'){if(!valid||status.state==='published_configuration')return;if(status.draft&&(loadedGraphId!==graph.id||loadedRevision!==status.revision)&&!window.confirm('Replace the current server draft revision '+status.revision+' with these local changes? Open the saved journey first to compare.'))return;input.draft=clone(graph);}else if(action==='publish'){if(!review||!exactDraft||review.revision!==status.revision||review.expiresAtMs<=Date.now()||!window.confirm('Publish this reviewed configuration? Live automation, customer enrollment and payment remain OFF.'))return;input.reviewToken=review.reviewToken;input.confirmed=true;}else if(action==='review'&&(!exactDraft||status.state==='published_configuration'))return;else if(action==='pause'&&(status.state!=='published_configuration'||!window.confirm('Pause this configuration? Its immutable version remains in history.')))return;void send(input);}
 $effect(()=>{const id=graph.id;if(status?.draft&&status.draft.id!==id){status=null;review=null;}});
</script>
<section aria-label="Graph configuration" class="publication">
 <div class="heading"><div><small>SERVER CONFIGURATION · RUNTIME OFF</small><strong>{status?label:'Configuration status'}</strong>{#if status}<span>Revision {status.revision} · Version {status.publicationVersion}</span>{/if}</div><button type="button" onclick={refresh} disabled={busy}>Refresh status</button></div>
 <p>Publish saves an immutable workflow version. It does not send messages, enroll customers or collect money.</p>
 {#if list.length}<label>Saved journeys<select bind:value={selected} disabled={busy||!!pending}><option value="">Choose saved journey</option>{#each list as item}<option value={item.graphId}>{item.name} · v{item.publicationVersion}</option>{/each}</select></label><button type="button" onclick={loadSelected} disabled={!selected||busy||!!pending}>Open saved journey</button>{/if}
 {#if more}<small>Latest 50 configurations. Older entries are not shown in this list.</small>{/if}
 {#if pending}<div role="status">A prior request needs exact recovery. <button type="button" disabled={busy} onclick={()=>send(pending!.input,true)}>Retry exact request</button></div>{/if}
 {#if status&&!pending}<div class="actions">
  {#if status.state==='published_configuration'}<button type="button" onclick={()=>start('pause')} disabled={busy}>Pause configuration</button>
  {:else}<button type="button" onclick={()=>start('save')} disabled={busy||!valid||exactDraft}>Save draft</button><button type="button" onclick={()=>start('review')} disabled={busy||!exactDraft||!valid}>Review for publication</button>{/if}
  {#if review&&exactDraft&&review.revision===status.revision&&status.state!=='published_configuration'}<button type="button" class="primary" onclick={()=>start('publish')} disabled={busy}>Publish configuration (runtime off)</button>{/if}
 </div>{/if}
 {#if role==='super_admin'&&status?.state==='published_configuration'&&exactDraft&&!pending}{#key actorUid+':'+graph.id+':'+status.publicationVersion}<PrivateGraphPilotPanel {actorUid} {role} graphId={graph.id} version={status.publicationVersion}/>{/key}{/if}
 {#if status&&!exactDraft&&status.state==='published_configuration'}<small>Local edits are not published. Pause before saving a change.</small>{/if}
 {#if notice}<p role="status">{notice}</p>{/if}
</section>
<style>
 .publication{display:grid;gap:7px;border:1px solid #d8e4d9;background:#f5f9f5;border-radius:12px;padding:10px;min-width:0}.heading{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.heading>div{display:grid;gap:3px}.heading small,.heading span,.publication small{font-size:11px;color:#486452}.heading strong{font-size:15px}.publication p{margin:0;font-size:12px;line-height:1.35}.publication label{display:grid;gap:4px;font-size:12px;font-weight:700}.publication select{min-width:0;width:100%;min-height:44px}.actions{display:flex;gap:7px;flex-wrap:wrap}.publication button{min-height:44px;border:1px solid #c2d5c6;border-radius:9px;padding:7px 10px;background:white;color:#254b31;font-weight:700;font-size:12px;white-space:normal}.publication button.primary{background:#285e3d;color:#fff}.publication button:disabled{opacity:.55}.actions button{flex:1 1 120px}

 .publication{background:#fff;border-color:#c9dbce;padding:9px;gap:6px;box-shadow:0 2px 8px #1538200a}.heading{padding:7px 8px;border-radius:8px;background:#eef5ef}.heading>div{min-width:0;gap:2px}.heading strong{font-size:14px;color:#234c35}.publication p{font-size:11px;line-height:1.4}.publication small{overflow-wrap:anywhere}.publication button{min-height:44px}.publication .actions{gap:5px}.publication button.primary{background:#214d34;color:white}.publication button:disabled{opacity:.55}
</style>
