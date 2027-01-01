<script lang="ts">
 import {untrack} from 'svelte';
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 import {lifecycleStages} from './orderLifecycleReviewModel';
 import AutomationStageTemplateSelector from './AutomationStageTemplateSelector.svelte';
 import OrderLifecycleReview from './OrderLifecycleReview.svelte';
 type Stage=typeof lifecycleStages[number]['stage'];
 type NoticeRow={stage:Stage;name:string;state:'matched'|'not_found'|'review_required'|'catalogue_incomplete';providerStatus?:string;body:string};
 type OrderCanvasStageRow={notice?:NoticeRow;stage:Stage;label:string;expectedName:string;state:'saved_verified'|'not_configured'|'review_required';name?:string;language?:'en';category?:'UTILITY';body?:string;verifiedAtMs?:number};
 type Details={version:number;automationEnabled:boolean;rows:OrderCanvasStageRow[]};
 let {actorUid,accessReady,editable,flags,layoutVersion,refreshKey=0,onToggle,onNames=()=>{},onDetails=()=>{}}:{actorUid:string;accessReady:boolean;editable:boolean;flags:Record<string,unknown>;layoutVersion:1|2;refreshKey?:number;onNames?:(names:Partial<Record<Stage,string>>)=>void;onDetails?:(rows:OrderCanvasStageRow[])=>void;onToggle:(stage:Stage,enabled:boolean)=>void}=$props();
 let details=$state<Details|null>(null),loading=$state(false),error=$state(''),mappingOpen=$state(false),expanded=$state<Stage|null>(null),generation=0;
 const valid=(value:unknown):value is Details=>{
  const d=value as Details;if(!d||!Number.isSafeInteger(d.version)||d.version<0||typeof d.automationEnabled!=='boolean'||!Array.isArray(d.rows)||d.rows.length!==5)return false;
  return lifecycleStages.every(s=>d.rows.filter(row=>row?.stage===s.stage).length===1)&&d.rows.every(row=>['saved_verified','not_configured','review_required'].includes(row.state)&&typeof row.expectedName==='string'&&/^[a-z0-9_]{1,128}$/.test(row.expectedName)&&(row.state!=='saved_verified'||typeof row.name==='string'&&/^[a-z0-9_]{1,128}$/.test(row.name)&&row.language==='en'&&row.category==='UTILITY'&&typeof row.body==='string'&&row.body.length>0&&row.body.length<=1024&&Number.isSafeInteger(row.verifiedAtMs)));
 };
 async function refresh(){const f=functions;const uid=actorUid;if(!accessReady||!f||auth?.currentUser?.uid!==uid)return;const stamp=++generation;loading=true;details=null;onNames({});onDetails([]);error='';
  try {const r=await httpsCallable(f,'manageWhatsAppOrderServiceMapping',{timeout:45000})({action:'canvasDetails'});if(stamp!==generation||!accessReady||auth?.currentUser?.uid!==uid)return;if(!valid(r.data))throw Error();details=r.data;onDetails(r.data.rows);onNames(Object.fromEntries(r.data.rows.filter(row=>row.state==='saved_verified').map(row=>[row.stage,row.name!] )));
   // A separate live catalogue read never changes saved detailed mappings.
   try{const result=await httpsCallable(f,'manageWhatsAppOrderServiceMapping',{timeout:45000})({action:'canvasNoticeDetails'});if(stamp!==generation||!accessReady||auth?.currentUser?.uid!==uid)return;const notices=(result.data as {rows?:NoticeRow[]})?.rows;if(Array.isArray(notices)&&notices.length===5&&lifecycleStages.every(s=>notices.filter(n=>n.stage===s.stage).length===1)&&notices.every(n=>/^[a-z0-9_]{1,128}$/.test(n.name)&&['matched','not_found','review_required','catalogue_incomplete'].includes(n.state)&&typeof n.body==='string'&&n.body.length<=1024)){details={...r.data,rows:r.data.rows.map(row=>({...row,notice:notices.find(n=>n.stage===row.stage)}))};onDetails(details.rows);}}catch{/* Unavailable notice proof is shown as unverified, never ready. */}}
  catch{if(stamp===generation){details=null;error='Saved template proof unavailable. No template or delivery setting changed.';}}
  finally{if(stamp===generation)loading=false;}
 }
 $effect(()=>{const uid=actorUid,ready=accessReady,changed=refreshKey;untrack(()=>{void changed;generation++;details=null;onNames({});onDetails([]);loading=false;error='';expanded=null;mappingOpen=false;if(uid&&ready)void refresh();});return()=>{generation++;};});
 const format=(ms:number)=>new Intl.DateTimeFormat('en-IN',{timeZone:'Asia/Kolkata',dateStyle:'medium',timeStyle:'short'}).format(ms);
</script>
<section class="stages" aria-label="Editable order-stage template branches">
 <header><div><strong>Order status templates · five editable stage branches</strong><small>{layoutVersion===1?'These controls edit the existing protected delivery node’s actual stage flags. Expand to create five persisted action nodes.':'These controls edit the actual five stage action nodes. Each event can reach only its matching protected template action.'}</small></div><button type="button" disabled={loading||!accessReady} onclick={()=>void refresh()}>{loading?'Checking…':'Refresh templates'}</button></header>
 {#if details}<small>Saved mapping v{details.version} · transport {details.automationEnabled?'enabled (runtime checks apply)':'off'}. Saved proof is not fresh Meta approval; delivery revalidates it.</small>{:else if error}<small role="alert">{error}</small>{:else}<small role="status">Checking saved template mapping…</small>{/if}
 <div class="stage-grid">
 {#each lifecycleStages as stage (stage.stage)}
  {@const row=details?.rows.find(r=>r.stage===stage.stage)}
  <article class="stage-card" aria-label={stage.label}>
   <label><input type="checkbox" checked={flags[stage.stage]===true} disabled={!editable} onchange={e=>onToggle(stage.stage,e.currentTarget.checked)}/> <strong>{stage.label}</strong></label>
   <small>{flags[stage.stage]===true?'Included in draft':'Disabled in draft'}</small>
   {#if row?.state==='saved_verified'}<span class="template-name">{row.name}</span><button type="button" class="preview" aria-expanded={expanded===stage.stage} onclick={()=>expanded=expanded===stage.stage?null:stage.stage}>{expanded===stage.stage?'Hide approved text':'View approved text'}</button>
    {#if expanded===stage.stage}<pre>{row.body}</pre><small>Saved approved Utility / English proof · {format(row.verifiedAtMs!)}</small>{/if}
   {:else if row}<small>{row.expectedName}</small><small role="status">{row.state==='not_configured'?'Not mapped':'Mapping requires review'}</small>
   {:else}<small>Template not verified</small>{/if}
   <small>Declared contact: {row?.notice?.name??'Notice approval not checked'}</small>
   <small role="status">{row?.notice?.state==='matched'?'Approved static notice':row?.notice?.providerStatus==='PENDING'?'Meta approval pending': 'Notice unavailable until approved'}</small>
   {#if expanded===stage.stage&&row?.notice}<pre>{row.notice.body}</pre><small>No private order details; sign-in required.</small>{/if}
   {#if expanded===stage.stage}<AutomationStageTemplateSelector stage={stage.stage} {actorUid} {accessReady} onChanged={()=>void refresh()}/>{:else if row?.state!=='saved_verified'}<button onclick={()=>expanded=stage.stage}>Choose template</button>{/if}
  </article>
 {/each}
 </div>
 <small>Stage changes are drafts. Save, publish and explicitly switch the bound version to update future execution. To review the actual template mapping, use the existing protected settings below; choose an approved compatible template on the stage. Changing approved wording requires separate Meta review.</small>
 <button class="mapping" type="button" disabled={!accessReady} onclick={()=>mappingOpen=!mappingOpen}>{mappingOpen?'Close existing template mapping':'Review / edit existing template mapping'}</button>
 {#if mappingOpen}<OrderLifecycleReview {actorUid}/>{/if}
</section>
<style>.stages{border:1px solid #fed7aa;background:#fff7ed;border-radius:10px;padding:8px;display:grid;gap:6px;min-width:0;max-height:40dvh;overflow:auto;flex:0 0 auto}.stages header{display:flex;align-items:center;justify-content:space-between;gap:8px}.stages header div{min-width:0;display:grid;gap:3px}.stages strong{font-size:13px}.stages small{display:block;font-size:11px;line-height:1.4;color:#57534e}.stage-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px}.stage-card{background:white;border:1px solid #e7d9ce;border-radius:9px;padding:7px;display:grid;gap:3px;align-content:start;min-width:0}.stage-card label{display:flex;align-items:center;gap:4px}.stage-card input{min-height:auto;flex:none}.template-name{font-size:11px;color:#166534;font-weight:650;overflow-wrap:anywhere}.stages button{background:white;border:1px solid #e7d9ce;border-radius:7px;padding:5px 8px;font:inherit;font-size:11px;cursor:pointer;min-height:30px;max-width:100%;white-space:normal}.stages button:disabled{opacity:.5;cursor:default}.preview{justify-self:start}.mapping{justify-self:start}.stages pre{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit;font-size:12px;line-height:1.4;color:#292524}.stages [role=alert]{color:#991b1b}@media(max-width:900px){.stage-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.stages{max-height:35dvh}}@media(max-width:360px){.stage-grid{grid-template-columns:minmax(0,1fr)}} </style>
