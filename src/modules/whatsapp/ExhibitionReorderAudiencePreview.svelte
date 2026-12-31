<script lang="ts">
 import {auth,functions} from '../../services/firebase/client';
 import {httpsCallable} from 'firebase/functions';
 type Event={id:string;revision:string;eventName:string;startDate:string;endDate:string;legacy?:boolean};
 type Template={id:string;name:string;language:string;status:string}|null|undefined;
 let {actorUid,audience,events,template,disabled=false}: {actorUid:string;audience:string;events:Event[];template:Template;disabled?:boolean}=$props();
 let busy=$state(false),result=$state<any>(null),error=$state('');
 const approved=$derived(template?.name==='wellwith_newyear_reorder_v2'&&template.language==='en'&&template.status==='APPROVED');
 const valid=$derived(!!actorUid&&['exhibitions_all','exhibitions_selected'].includes(audience)&&events.length>0&&(audience==='exhibitions_all'||!events.some(e=>e.legacy)));
 async function review(){if(!functions||busy||!valid||auth?.currentUser?.uid!==actorUid)return;busy=true;error='';result=null;const uid=actorUid;
  try{const response=(await httpsCallable(functions,'manageWhatsAppBroadcastCentre',{timeout:480000})({action:'reviewExhibitionReorderAudience',audience,events:events.map(e=>({id:e.id,revision:e.revision})),...(approved&&template?{templateId:template.id}:{})})).data;
   if(auth?.currentUser?.uid===uid)result=response;
  }catch(e){if(auth?.currentUser?.uid===uid)error=e instanceof Error?e.message:'Audience review unavailable.';}finally{busy=false;}
 }
</script>
<section class="reorder-review" aria-label="Exhibition reorder audience preview">
 <h3>Exhibition reorder preview</h3>
 <p>Review exact matched exhibition customers, including a verified legacy alias, before preparing a new campaign. No messages are sent.</p>
 {#if !approved}<small>The new reorder template without the lifetime-price promise is not approved/selected yet. Audience-only review is available.</small>{/if}
 <button disabled={busy||disabled||!valid} onclick={()=>void review()}>{busy?'Checking current audience…':'Preview reorder audience'}</button>
 {#if error}<p role="alert">{error}</p>{/if}
 {#if result?.state==='reorder_preview'}
  <div class="counts"><div><b>{result.attributedUnique}</b><span>Exact attributed customers</span></div><div><b>{result.activeUnique}</b><span>Active matched identities</span></div><div><b>{result.policyQualified}</b><span>Pass audience checks</span></div><div><b>{result.heldAttributed}</b><span>Held customers</span></div></div>
  <small>Held reasons may overlap: {result.permissionHeld} missing reusable permission; {result.priorDeliveryHeld} previous delivery held; {result.attributionHeld} sale/event evidence; {result.inactiveOrIdentityHeld} inactive or identity held; {result.stopOrHistoryHeld} additional STOP/history checks among other matches.</small>
  {#if result.overlap}<p>Previous install campaign among current matched customers: {result.overlap.delivered} delivered/read, {result.overlap.failed} failed, {result.overlap.pendingOrOther} pending/other, {result.overlap.notInPrior} not recorded in that campaign.</p>{/if}
  {#if result.aliasVerified}<small>Verified duplicate event used only for read-only attribution. No records changed.</small>{/if}
  {#if result.globalUnattributed!==null&&result.globalUnattributed>0}<small>{result.globalUnattributed} other exhibition CRM records lack exact event attribution; not included in this preview.</small>{/if}
  {#if result.templateApproved}<p>Exact approved message: {result.template.name} · {result.template.language}</p><p>{result.template.body}</p>{#if result.template.button}<small>{result.template.button.label} · {result.template.button.url}</small>{/if}{/if}
  <p role="status">0 send-ready. Preview only. Marketing Messages bulk sending is OFF; no Cloud API fallback or campaign creation.</p>
 {:else if result}<p role="alert">Audience review held: {String(result.reason??'verification_required').replaceAll('_',' ')}. {#if result.canonicalAttributed!==null&&result.canonicalAttributed!==undefined}{result.canonicalAttributed} canonical-only attributed records; full count withheld.{/if} No messages sent.</p>{/if}
</section>
<style>
 .reorder-review{display:grid;gap:.65rem}.reorder-review h3,.reorder-review p{margin:0}.reorder-review small{color:#7a665c}.reorder-review button{min-height:44px;border:1px solid #d9a58c;background:#fff7ed;color:#9a3412;border-radius:.6rem;padding:.65rem;font-weight:700}.reorder-review button:disabled{opacity:.6}.counts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem}.counts div{display:grid;padding:.65rem;border:1px solid #e7d6cc;border-radius:.5rem;overflow-wrap:anywhere}.counts b{font-size:1.3rem}.counts span{font-size:.75rem}
</style>
