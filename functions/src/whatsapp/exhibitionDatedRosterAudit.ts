/** Owner-only counts for exhibition records not linked to a canonical event.
 * A date-window candidate is never a membership assignment, consent or send
 * eligibility. No PII or source document paths leave the server. */
import {getFirestore,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {readCrmExhibitionRosterSnapshot,type RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {crmExhibitionSegment,MAX_CRM_ROSTER,type CrmRosterRow} from './exhibitionBroadcastRosterCounts.js';
import {LEGACY_POS_EVENT_ID,type EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
const bounded=5000;
const safe=(x:unknown)=>typeof x==='string'?x:'';
const owner=(p:any,claim:string)=>p?.status==='active'&&p.role===claim&&['owner','super_admin'].includes(claim);
const day=(x:unknown):x is string=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const indiaDate=(x:unknown)=>x instanceof Timestamp?new Date(x.toMillis()+19800000).toISOString().slice(0,10):'';
const phone=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let n=x.replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return /^[6-9]\d{9}$/.test(n)?n:'';};
const key=(x:unknown)=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const hold=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false});
type Customer=CrmRosterRow&{source?:unknown;acquisitionEventId?:unknown;acquisitionEventName?:unknown;customerRevision?:string};
type Source={kind:'sale'|'capture'|'import';id:string;customerId:string;mobile:string;normalizedMobile?:string;eventId:string;date:string;eventName?:string;venue?:string;city?:string;location?:string;startDate?:string;endDate?:string;status?:string;channel?:string;transactionChannel?:string;source?:string;rowDigest?:string;purchaseKind?:string;invoiceNo?:string;sourceRevision?:string};
type Count={rows:number;customers:Set<string>};
const add=(map:Map<string,Count>,kind:string,customerId='')=>{const c=map.get(kind)??{rows:0,customers:new Set<string>()};c.rows++;if(customerId)c.customers.add(customerId);map.set(kind,c);};
const readonlyCounts=(m:Map<string,Count>)=>Object.fromEntries([...m].map(([k,c])=>[k,{rows:c.rows,customers:c.customers.size}]));
const conflicts=(r:Source,e:EventSnapshot)=>!!(r.eventName&&r.eventName!==e.eventName||r.venue&&r.venue!==e.venue||r.city&&r.city!==e.city||r.location&&r.location!==e.venue+', '+e.city||r.startDate&&r.startDate!==e.startDate||r.endDate&&r.endDate!==e.endDate);
export function planDatedExhibitionAudit(customers:Customer[],events:EventSnapshot[],assignedIds:string[],sources:Source[],asOf=indiaDate(Timestamp.now()),onExactCandidate?:(c:Customer,r:Source,e:EventSnapshot)=>void){
 if(!day(asOf)||customers.length>MAX_CRM_ROSTER||events.length>51||sources.length>bounded*3||events.some(e=>!day(e.startDate)||!day(e.endDate)||e.startDate>e.endDate)||new Set(events.map(e=>e.id)).size!==events.length)return hold('source_or_event_cap');
 const canonical=events.filter(e=>e.id!==LEGACY_POS_EVENT_ID),legacy=events.find(e=>e.id===LEGACY_POS_EVENT_ID),byId=new Map<string,Customer>(),byPhone=new Map<string,Set<string>>();
 for(const c of customers){if(!key(c.id)||byId.has(c.id))return hold('ambiguous_customer_roster');byId.set(c.id,c);for(const n of [phone(c.mobile),phone(c.mobileNormalized),phone(c.alternateMobile)])if(n){const set=byPhone.get(n)??new Set<string>();set.add(c.id);byPhone.set(n,set);}}
 const assigned=new Set(assignedIds),selected=customers.filter(crmExhibitionSegment),remaining=selected.filter(c=>!assigned.has(c.id)),unmatched=new Map(remaining.map(c=>[c.id,c])),uniqueNumbers=new Set(remaining.map(c=>phone(c.mobile)).filter(Boolean));
 const verified=(c:Customer,n=phone(c.mobile))=>!!n&&phone(c.mobile)===n&&(!c.mobileNormalized||phone(c.mobileNormalized)===n)&&byPhone.get(n)?.size===1&&c.status==='active';
 const valid=remaining.filter(c=>verified(c)),eligible=new Set(valid.map(c=>c.id)),linked=new Set<string>(),candidate=new Set<string>(),mobileOnly=new Set<string>(),imported=new Set<string>();
 const types=new Map<string,Count>(),reason=new Map<string,Count>(),origins=new Map<string,Count>();
 const byEvent=new Map(canonical.map(e=>[e.id,{eventId:e.id,eventName:e.eventName,startDate:e.startDate,endDate:e.endDate,exact:new Set<string>(),mobile:new Set<string>(),imported:new Set<string>(),metadata:new Set<string>()}]));
 const eventCandidates=new Map<string,Set<string>>();
 // Only a unique actual canonical date window is a candidate. An overlapping
 // old legacy setting is ignored ONLY for its exact matching canonical identity
 // and date span; an unrelated legacy event is still a conflict.
 const legacyAlias=legacy&&canonical.find(e=>e.eventName===legacy.eventName&&e.venue===legacy.venue&&e.city===legacy.city&&e.startDate===legacy.startDate&&e.endDate<=legacy.endDate);
 for(const c of remaining){add(origins,c.source==='historical_sale_sync'?'historical_sale_sync':c.acquisitionSource==='vyapar_previous_purchases'?'vyapar_import':c.acquisitionEventId?'acquisition_event_id_present':c.acquisitionEventName?'acquisition_event_name_only':'other_or_unknown',c.id);}
 for(const r of sources){
  const n=phone(r.mobile),ids=n?byPhone.get(n):undefined;
  const exact=r.customerId?unmatched.get(r.customerId):undefined;
  const mobile=ids?.size===1?unmatched.get([...ids][0]):undefined;
  const c=exact??mobile;
  // Foreign nonempty canonical ID never gets remapped by a mobile match.
  if(!c)continue;
  linked.add(c.id);
  if(!eligible.has(c.id)){add(reason,'identity_or_inactive_held',c.id);continue;}
  let kind:string;
  if(r.kind==='import'){
   if(!exact||r.source!=='vyapar'||r.channel!=='exhibition'||!['purchase','free'].includes(r.purchaseKind??'')||!(/^[a-f0-9]{64}$/.test(r.rowDigest??''))){add(reason,'import_provenance_held',c.id);continue;}
   // Import rows store canonical ID and source name but no original mobile;
   // report separately, not as current mobile/ownership-verified evidence.
   kind='imported_purchase_date_review';
  }else{
   if(r.customerId&&!exact||!n||!verified(c,n)||r.normalizedMobile&&phone(r.normalizedMobile)!==n){add(reason,'foreign_or_mismatched_identity',c.id);continue;}
   if(r.kind==='sale'&&(r.status!=='completed'||r.channel!=='exhibition'||r.transactionChannel&&r.transactionChannel!=='exhibition')){add(reason,'noncompleted_or_unverified_channel',c.id);continue;}
   kind=exact?r.kind==='sale'?'exact_customer_sale':'exact_customer_capture':r.kind==='sale'?'unique_mobile_only_sale_review':'unique_mobile_only_capture_review';
  }
  add(types,kind,c.id);
  if(r.eventId){add(reason,canonical.some(e=>e.id===r.eventId)?'existing_explicit_event_held':r.eventId===LEGACY_POS_EVENT_ID?'legacy_event_id_held':'other_old_event_id_held',c.id);continue;}
  if(!day(r.date)||r.date>asOf){add(reason,'missing_or_invalid_actual_date',c.id);continue;}
  const windows=canonical.filter(e=>e.startDate<=r.date&&r.date<=e.endDate);
  if(legacy&&!legacyAlias&&legacy.startDate<=r.date&&r.date<=legacy.endDate){add(reason,'overlapping_or_unresolved_legacy_window',c.id);continue;}
  if(windows.length!==1){add(reason,windows.length?'overlapping_canonical_windows':'outside_canonical_windows',c.id);continue;}
  const e=windows[0],result=byEvent.get(e.id)!;
  if(conflicts(r,e)){add(reason,'contradictory_event_metadata',c.id);continue;}
  if(kind==='imported_purchase_date_review'){result.imported.add(c.id);imported.add(c.id);continue;}
  if(kind.includes('mobile_only')){result.mobile.add(c.id);mobileOnly.add(c.id);continue;}
  result.exact.add(c.id);candidate.add(c.id);onExactCandidate?.(c,r,e);
  if(r.eventName&&r.eventName===e.eventName&&(r.location===e.venue+', '+e.city||r.venue===e.venue&&r.city===e.city))result.metadata.add(c.id);
  const candidateEvents=eventCandidates.get(c.id)??new Set<string>();candidateEvents.add(e.id);eventCandidates.set(c.id,candidateEvents);
 }
 return {state:'dated_evidence_counts_only' as const,asOf,crmExhibitionRows:selected.length,baselineExactCustomers:assigned.size,unmatchedCrmRows:remaining.length,unmatchedUniqueValidMobiles:uniqueNumbers.size,unmatchedActiveUniqueIdentity:valid.length,unmatchedIdentityOrInactive:remaining.length-valid.length,unmatchedWithNoLinkedSource:valid.filter(c=>!linked.has(c.id)).length,exactDateCandidateCustomers:candidate.size,mobileOnlyDateReviewCustomers:mobileOnly.size,importedDateReviewCustomers:imported.size,stillWithoutExactDateCandidate:valid.length-candidate.size,multipleCandidateEvents:[...eventCandidates.values()].filter(x=>x.size>1).length,origins:readonlyCounts(origins),sourceEvidence:readonlyCounts(types),heldEvidence:readonlyCounts(reason),perEvent:[...byEvent.values()].map(e=>({eventId:e.eventId,eventName:e.eventName,startDate:e.startDate,endDate:e.endDate,exactDateCandidates:e.exact.size,exactEventMetadataCandidates:e.metadata.size,mobileOnlyDateReview:e.mobile.size,importedDateReview:e.imported.size})),marketingEligible:0,sendEnabled:false,phonesExposed:false};
}
export async function readDatedExhibitionAudit(db:Firestore,uid:string,claim:string,manifest:RosterManifest){
 const requireOwner=async()=>{if(!owner((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Active Owner or Super Admin only.');};await requireOwner();
 if(manifest?.audience!=='exhibitions_all')return hold('all_event_manifest_required');
 const result=await db.runTransaction(async tx=>{
  if(!owner((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  const baseline=await readCrmExhibitionRosterSnapshot(db,tx,uid,manifest);
  if(baseline.counts.state!=='counts_only')return hold('exact_event_manifest_required');
  const saleFields=['customerId','customerMobile','exhibitionId','exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate','saleDate','channel','transactionChannel','status','invoiceNo'];
  const [cust,byChannel,byLegacyChannel,byPrefix,captures,history]=await Promise.all([
   tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile','crmSegmentChannel','acquisitionChannel','acquisitionSource','type','lastInvoiceNo','status','source','acquisitionEventId','acquisitionEventName').limit(MAX_CRM_ROSTER+1)),
   tx.get(db.collection('sales').where('channel','==','exhibition').select(...saleFields).limit(bounded+1)),
   tx.get(db.collection('sales').where('transactionChannel','==','exhibition').select(...saleFields).limit(bounded+1)),
   tx.get(db.collection('sales').where('invoiceNo','>=','EX-').where('invoiceNo','<=','EX-\uf8ff').select(...saleFields).limit(bounded+1)),
   tx.get(db.collection('exhibitionCaptures').select('customerId','mobile','mobileNormalized','exhibitionId','exhibitionName','exhibitionLocation','exhibitionStartDate','exhibitionEndDate','createdAt').limit(bounded+1)),
   tx.get(db.collection('previousPurchases').where('sourceChannel','==','exhibition').select('customerId','source','rowDigest','date','sourceChannel','kind').limit(bounded+1))
  ]);
  if(cust.size>MAX_CRM_ROSTER||[byChannel,byLegacyChannel,byPrefix,captures,history].some(s=>s.size>bounded))return hold('source_cap');
  const sales=new Map([...byChannel.docs,...byLegacyChannel.docs,...byPrefix.docs].map(d=>[d.id,d]));if(sales.size>bounded)return hold('source_cap');
  const rows:Source[]=[...sales.values()].map(d=>({kind:'sale',id:d.id,customerId:safe(d.get('customerId')),mobile:safe(d.get('customerMobile')),eventId:safe(d.get('exhibitionId')),date:safe(d.get('saleDate')),eventName:safe(d.get('exhibitionName')),venue:safe(d.get('exhibitionVenue')),city:safe(d.get('exhibitionCity')),startDate:safe(d.get('exhibitionStartDate')),endDate:safe(d.get('exhibitionEndDate')),channel:safe(d.get('channel')),transactionChannel:safe(d.get('transactionChannel')),status:safe(d.get('status')),invoiceNo:safe(d.get('invoiceNo'))}));
  rows.push(...captures.docs.map(d=>({kind:'capture' as const,id:d.id,customerId:safe(d.get('customerId')),mobile:safe(d.get('mobile')),normalizedMobile:safe(d.get('mobileNormalized')),eventId:safe(d.get('exhibitionId')),date:indiaDate(d.get('createdAt')),eventName:safe(d.get('exhibitionName')),location:safe(d.get('exhibitionLocation')),startDate:safe(d.get('exhibitionStartDate')),endDate:safe(d.get('exhibitionEndDate'))})),...history.docs.map(d=>({kind:'import' as const,id:d.id,customerId:safe(d.get('customerId')),mobile:'',eventId:'',date:safe(d.get('date')),source:safe(d.get('source')),rowDigest:safe(d.get('rowDigest')),channel:safe(d.get('sourceChannel')),purchaseKind:safe(d.get('kind'))})));
  return planDatedExhibitionAudit(cust.docs.map(d=>({id:d.id,...d.data()} as Customer)),baseline.events,[...new Set(baseline.members.map(m=>m.customerId))],rows);
 },{readOnly:true});await requireOwner();return result;
}
export const reviewExhibitionDatedRoster=onCall({cors:callableCors,region:'asia-south1',timeoutSeconds:120,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async r=>{
 const uid=r.auth?.uid,claim=String(r.auth?.token?.role??'');if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 if(!r.data||Object.keys(r.data).sort().join(',')!=='audience,events')throw new HttpsError('invalid-argument','Review all event dates.');
 return readDatedExhibitionAudit(getFirestore(),uid,claim,r.data);
});
