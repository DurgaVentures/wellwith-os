<script lang="ts">
 import {onDestroy} from 'svelte';import {httpsCallable} from 'firebase/functions';import {auth,functions} from '../../services/firebase/client';
 type Event={id:string;revision:string};
 type Count={rows:number;customers:number};
 type EventCount={eventId:string;eventName:string;startDate:string;endDate:string;exactDateCandidates:number;exactEventMetadataCandidates:number;mobileOnlyDateReview:number;importedDateReview:number};
 type Result={state:'dated_evidence_counts_only';asOf:string;baselineExactCustomers:number;unmatchedUniqueValidMobiles:number;unmatchedActiveUniqueIdentity:number;unmatchedIdentityOrInactive:number;unmatchedWithNoLinkedSource:number;exactDateCandidateCustomers:number;mobileOnlyDateReviewCustomers:number;importedDateReviewCustomers:number;stillWithoutExactDateCandidate:number;perEvent:EventCount[];origins:Record<string,Count>;sourceEvidence:Record<string,Count>;heldEvidence:Record<string,Count>;marketingEligible:0;sendEnabled:false;phonesExposed:false};
 let {actorUid,audience,events,disabled=false}:{actorUid:string;audience:string;events:Event[];disabled?:boolean}=$props();
 const labels:Record<string,string>={historical_sale_sync:'Historical sales sync',vyapar_import:'Previous purchase import',acquisition_event_id_present:'Existing acquisition event ID',acquisition_event_name_only:'Acquisition event name only',other_or_unknown:'Other or unknown origin',exact_customer_sale:'Completed sale · exact ID and mobile',exact_customer_capture:'Capture · exact ID and mobile',unique_mobile_only_sale_review:'Sale · unique mobile, no customer ID',unique_mobile_only_capture_review:'Capture · unique mobile, no customer ID',imported_purchase_date_review:'Reviewed historical purchase · no original mobile',identity_or_inactive_held:'Identity or inactive record',foreign_or_mismatched_identity:'Foreign or mismatched identity',noncompleted_or_unverified_channel:'Uncompleted or channel not verified',import_provenance_held:'Historical import provenance held',existing_explicit_event_held:'Existing explicit event held',legacy_event_id_held:'Legacy event ID held',other_old_event_id_held:'Other old event ID',missing_or_invalid_actual_date:'Missing / invalid actual date',overlapping_canonical_windows:'Overlapping event dates',overlapping_or_unresolved_legacy_window:'Unresolved legacy window',outside_canonical_windows:'Outside known dates',contradictory_event_metadata:'Contradictory event details'};
 const manifest=$derived(JSON.stringify([actorUid,audience,events.map(e=>[e.id,e.revision]).sort()]));
 let request=$state(''),result=$state<Result|null>(null),error=$state(''),busy=$state(false);let alive=true,seq=0;
 const shown=$derived(request===manifest?result:null),shownError=$derived(request===manifest?error:'');
 const integer=(x:unknown)=>typeof x==='number'&&Number.isSafeInteger(x)&&x>=0;
 const isCounts=(x:any):x is Record<string,Count>=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.entries(x).every(([k,v]:any)=>Object.hasOwn(labels,k)&&v&&integer(v.rows)&&integer(v.customers));
 function valid(x:any):x is Result{return x?.state==='dated_evidence_counts_only'&&x.sendEnabled===false&&x.marketingEligible===0&&x.phonesExposed===false&&typeof x.asOf==='string'&&['baselineExactCustomers','unmatchedUniqueValidMobiles','unmatchedActiveUniqueIdentity','unmatchedIdentityOrInactive','unmatchedWithNoLinkedSource','exactDateCandidateCustomers','mobileOnlyDateReviewCustomers','importedDateReviewCustomers','stillWithoutExactDateCandidate'].every(k=>integer(x[k]))&&Array.isArray(x.perEvent)&&x.perEvent.length<=50&&x.perEvent.every((e:any)=>typeof e.eventId==='string'&&typeof e.eventName==='string'&&typeof e.startDate==='string'&&typeof e.endDate==='string'&&['exactDateCandidates','exactEventMetadataCandidates','mobileOnlyDateReview','importedDateReview'].every(k=>integer(e[k])))&&isCounts(x.origins)&&isCounts(x.sourceEvidence)&&isCounts(x.heldEvidence);}
 async function review(){
  const service=functions,uid=actorUid,selected=manifest;if(!service||!uid||auth?.currentUser?.uid!==uid||busy||disabled||audience!=='exhibitions_all'||!events.length)return;const attempt=++seq;
  busy=true;request=selected;result=null;error='';
  try{const x=(await httpsCallable(service,'reviewExhibitionDatedRoster',{timeout:120000})({audience,events:events.map(e=>({id:e.id,revision:e.revision}))})).data;
   if(!alive||attempt!==seq||manifest!==selected||auth?.currentUser?.uid!==uid)return;
   if(!valid(x)){error='Source or event review incomplete. Refresh all exhibitions and retry; no assignments changed.';return;}
   result=x;
  }catch{if(alive&&attempt===seq&&manifest===selected&&auth?.currentUser?.uid===uid)error='Unable to review unmatched records. Verify owner sign-in and retry.';}
  finally{if(alive&&attempt===seq)busy=false;}
 }
 onDestroy(()=>{alive=false;seq++;});
</script>
<section class="audit" aria-label="Unmatched exhibition records audit">
 <h3>Unmatched CRM records · date evidence</h3><p>Read completed exhibition sales, captures and historical purchases. Dates alone are not event assignments or consent.</p>
 <button type="button" disabled={disabled||busy||!actorUid||audience!=='exhibitions_all'||!events.length} onclick={()=>void review()}>{busy?'Checking historical records…':'Check unmatched exhibition records'}</button>
 {#if audience!=='exhibitions_all'}<small>Choose All exhibitions to check overlapping dates.</small>{/if}
 {#if shownError}<p role="alert">{shownError}</p>{/if}
 {#if shown}<div class="stats" role="status"><div><small>Already exact</small><b>{shown.baselineExactCustomers}</b></div><div><small>Unmatched valid numbers</small><b>{shown.unmatchedUniqueValidMobiles}</b></div><div><small>Exact ID + date candidates</small><b>{shown.exactDateCandidateCustomers}</b></div><div><small>Still without exact candidate</small><b>{shown.stillWithoutExactDateCandidate}</b></div></div>
 <p>Mobile-only: {shown.mobileOnlyDateReviewCustomers} · Imported dates: {shown.importedDateReviewCustomers} · Identity / inactive held: {shown.unmatchedIdentityOrInactive} · No linked source: {shown.unmatchedWithNoLinkedSource}.</p>
 {#each shown.perEvent as e(e.eventId)}<div class="row"><strong>{e.eventName}</strong><small>{e.startDate} – {e.endDate}</small><span>{e.exactDateCandidates} exact ID/date · {e.mobileOnlyDateReview} mobile-only · {e.importedDateReview} historical</span></div>{/each}
 <details><summary>Source and held evidence</summary>{#each [{title:'CRM origin',counts:shown.origins},{title:'Source evidence',counts:shown.sourceEvidence},{title:'Held evidence',counts:shown.heldEvidence}] as group}<h4>{group.title}</h4>{#each Object.entries(group.counts) as [key,c]}<div class="row"><span>{labels[key]}</span><small>{c.customers} customers · {c.rows} source rows</small></div>{/each}{/each}</details>
 <small>Counts as of {shown.asOf}. Customers may appear in more than one event or evidence category. No CRM event, permission, or campaign was changed.</small>{/if}
</section>
<style>
 .audit{border:1px solid #d9e6dc;border-radius:12px;padding:12px;min-width:0;display:grid;gap:8px;background:#fff}.audit h3,.audit h4,.audit p{margin:0}.audit small{color:#526861;font-size:12px}.audit p{font-size:13px;line-height:1.5}.audit button{min-height:44px;border:1px solid #b6cdbd;border-radius:9px;background:#eef6ef;color:#1d4930;padding:8px 12px;font:inherit;font-weight:650;cursor:pointer}.audit button:disabled{opacity:.55;cursor:not-allowed}.stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}.stats>div{padding:7px;border-radius:8px;background:#f1f5f0;min-width:0}.stats b,.stats small,.row>*{display:block;overflow-wrap:anywhere}.stats b{font-size:18px}.row{border-top:1px solid #e4ece4;padding:7px 0;font-size:12px}.audit summary{cursor:pointer;min-height:32px;line-height:32px}.audit details h4{margin:8px 0;font-size:13px}
</style>
