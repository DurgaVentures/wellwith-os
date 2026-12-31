import {newYearOfferRecipientAlreadyAttempted} from './newYearOfferRecipientLock.js';
/** Exact New Year exhibition audience review. Read-only; never reuses app-link permission.
 * Existing paper receipts are only eligible when their actual one-time offer wording
 * was separately recorded and the exact current proof still matches.
 */
import {createHash} from 'node:crypto';
import type {Firestore,Transaction,DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readDatedEventWindow,readPromisedDatedRoster} from './exhibitionBroadcastDatedMembers.js';
import {LEGACY_POS_EVENT_ID} from './exhibitionInstallAudiencePreviewPlan.js';
import type {EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
import type {RosterManifest} from './exhibitionBroadcastRosterReader.js';
import type {LegacyAliasReview} from './exhibitionBroadcastLegacyAlias.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {planPhysicalPaperReview,type PhysicalEventSource} from './exhibitionBroadcastPhysicalPaper.js';
import {grantKey,reusableGrantValid,type Grant,type GrantReceipt,type ListIdentity} from './reusableBroadcastModel.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
import type {Campaign,RecipientRecord} from './exhibitionBroadcastModel.js';
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hash=(x:unknown)=>rawHash(JSON.stringify(x));
const revision=(d:DocumentSnapshot)=>d.updateTime?rawHash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const phone=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v.trim())?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const date=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
const active=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
const fail=(reason:string)=>({state:'review_required' as const,reason,eligible:0,sendEnabled:false,phonesExposed:false});
export type NewYearAttestationMember={customerId:string;name:string;mobile:string;eventId:string;eventRevision:string;active:boolean;membershipSource?:{path:string;revision:string};rosterBinding?:string;rosterBindingSources?:{path:string;revision:string}[];datedWindowDigest?:string};
export type NewYearAttestationCandidate={member:NewYearAttestationMember;customerRevision:string;purchase:{path:string;revision:string};suppressionDigest:string};
export type NewYearAudienceInput={manifest:RosterManifest;requestId:string;physicalSources?:PhysicalEventSource[]};
/** This is an exact permission descriptor, NOT a suggestion to create or assert paperwork.
 * Only use if this exact wording was independently verified and recorded via the existing
 * physical paper review. Otherwise use an existing reusable future-offers grant. */
export const NEW_YEAR_ONE_TIME_SCOPE='WELLWITH New Year 2027 one-time WhatsApp promotional offer: Sea Buckthorn Juice 300 ml, ₹700 prepaid, one free product, free home delivery.';
export function resolveNewYearCanonicalManifest(global:EventSnapshot[],requested:RosterManifest){
 if(!requested||!['exhibitions_all','exhibitions_selected'].includes(requested.audience)||!Array.isArray(requested.events)||!requested.events.length||requested.events.length>51||new Set(requested.events.map(e=>e.id)).size!==requested.events.length)return null;
 const byId=new Map(global.map(e=>[e.id,e]));if(requested.events.some(e=>!e||!hex(e.revision)||byId.get(e.id)?.revision!==e.revision)||requested.audience==='exhibitions_all'&&requested.events.length!==global.length||requested.audience==='exhibitions_selected'&&requested.events.some(e=>e.id===LEGACY_POS_EVENT_ID))return null;
 const legacy=global.find(e=>e.id===LEGACY_POS_EVENT_ID);let aliasReview:LegacyAliasReview|undefined;
 if(legacy){const matches=global.filter(e=>e.id!==LEGACY_POS_EVENT_ID&&!!legacy.eventName&&!!legacy.venue&&!!legacy.city&&e.eventName===legacy.eventName&&e.venue===legacy.venue&&e.city===legacy.city&&e.startDate===legacy.startDate&&date(e.startDate)&&date(e.endDate)&&date(legacy.endDate)&&e.endDate>=e.startDate&&e.endDate<=legacy.endDate);if(matches.length!==1)return null;const e=matches[0];aliasReview={legacyRevision:legacy.revision,targetId:e.id,targetRevision:e.revision,confirmed:true};}
 return {manifest:{audience:'exhibitions_all' as const,events:global.map(e=>({id:e.id,revision:e.revision}))},...(aliasReview?{aliasReview}:{}),datedRoster:true as const,selected:new Set(requested.events.filter(e=>e.id!==LEGACY_POS_EVENT_ID).map(e=>e.id))};
}
/** One logical person and number, most recent unique exact exhibition. */
export function chooseNewYearMembers(members:NewYearAttestationMember[],events:EventSnapshot[],selected:Set<string>){
 const byEvent=new Map(events.map(e=>[e.id,e])),eventRows=members.filter(m=>selected.has(m.eventId)),customer=new Map<string,NewYearAttestationMember[]>(),mobile=new Map<string,Set<string>>();
 for(const m of eventRows){const a=customer.get(m.customerId)??[];a.push(m);customer.set(m.customerId,a);const b=mobile.get(m.mobile)??new Set<string>();b.add(m.customerId);mobile.set(m.mobile,b);}
 const chosen:NewYearAttestationMember[]=[];let identityHeld=0;
 for(const a of customer.values()){
  if(new Set(a.map(x=>x.mobile)).size!==1||mobile.get(a[0].mobile)?.size!==1||!id(a[0].customerId)||!/^[6-9]\d{9}$/.test(a[0].mobile)||a.some(m=>m.active!==true||!byEvent.has(m.eventId)||byEvent.get(m.eventId)!.revision!==m.eventRevision||!m.membershipSource||!hex(m.membershipSource.revision))){identityHeld++;continue;}
  a.sort((x,y)=>byEvent.get(y.eventId)!.endDate.localeCompare(byEvent.get(x.eventId)!.endDate)||byEvent.get(y.eventId)!.startDate.localeCompare(byEvent.get(x.eventId)!.startDate));const top=byEvent.get(a[0].eventId)!;
  const tied=a.filter(m=>byEvent.get(m.eventId)!.endDate===top.endDate&&byEvent.get(m.eventId)!.startDate===top.startDate);
  if(tied.length!==1){identityHeld++;continue;}
  chosen.push(a[0]);
 }
 return {chosen,identityHeld,unique:customer.size};
}
export async function readNewYearExhibitionAudienceCore(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,input:NewYearAudienceInput){
 if(!active((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Active Owner required.');
 if(!input||!id(input.requestId)||!/^[0-9]{1,64}$/.test(line))return {summary:fail('exact_event_manifest_required'),eligibleRows:[],attestationCandidates:[]};
 const global=await readDatedEventWindow(db,tx),canonical=global&&resolveNewYearCanonicalManifest(global.events,input.manifest);if(!global||!canonical)return {summary:fail('exact_legacy_event_review_required'),eligibleRows:[],attestationCandidates:[]};
 const roster=await readPromisedDatedRoster(db,tx,uid,canonical);
 if(roster.counts.state!=='counts_only'||roster.counts.legacyMappingRequired||roster.members.length>400)return {summary:fail('exact_dated_exhibition_roster_required'),eligibleRows:[],attestationCandidates:[]};
 const {chosen,identityHeld,unique}=chooseNewYearMembers(roster.members as NewYearAttestationMember[],roster.events,canonical.selected);
 const summary={state:'new_year_audience_review' as const,eligible:0,uniqueVerifiedExhibitionCustomers:unique,identityHeld,purchaseHeld:0,permissionHeld:0,suppressed:0,historyHeld:0,providerHeld:0,reusablePermission:0,exactOneTimePermission:0,unmatchedExhibitionRecords:roster.counts.eventAssignmentPending??0,sendEnabled:false as const,phonesExposed:false as const};
 const attestationCandidates:NewYearAttestationCandidate[]=[];
 const eligibleRows:{member:NewYearAttestationMember;eventLabel:string;customerRevision:string;purchase:{path:string;revision:string};permission:{kind:'reusable'|'one_time';digest:string;receiptId:string};suppressionDigest:string}[]=[];
 const sources=input.physicalSources??[];const eventMap=new Map(roster.events.map(e=>[e.id,e]));
 // Approved copy thanks purchasers, not merely acquisition/capture leads. Require
 // completed same-customer, same-phone, dated exhibition purchase evidence.
 const sales=await tx.get(db.collection('sales').where('channel','==','exhibition').select('customerId','customerMobile','exhibitionId','exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate','saleDate','channel','transactionChannel','status').limit(5001));
 if(sales.size>5000)return {summary:fail('completed_purchase_evidence_cap'),eligibleRows:[],attestationCandidates:[]};
 const purchaseByCustomer=new Map<string,DocumentSnapshot[]>();for(const d of sales.docs){const customer=d.get('customerId');if(typeof customer!=='string')continue;const list=purchaseByCustomer.get(customer)??[];list.push(d);purchaseByCustomer.set(customer,list);}
 const purchaseFor=(m:NewYearAttestationMember)=>{const event=eventMap.get(m.eventId);if(!event)return null;
  const legacy=canonical.aliasReview&&global.events.find(e=>e.id===LEGACY_POS_EVENT_ID);
  const matches=(purchaseByCustomer.get(m.customerId)??[]).filter(d=>{
   const day=d.get('saleDate'),eventId=d.get('exhibitionId'),legacyMatch=eventId===LEGACY_POS_EVENT_ID&&legacy&&canonical.aliasReview?.targetId===event.id;
   if(d.get('status')!=='completed'||d.get('channel')!=='exhibition'||d.get('transactionChannel')&&d.get('transactionChannel')!=='exhibition'||phone(d.get('customerMobile'))!==m.mobile||!date(day)||day<event.startDate||day>event.endDate||!hex(revision(d)))return false;
   if(eventId!==event.id&&!legacyMatch&&eventId)return false;
   if(!eventId){const dated=!!m.datedWindowDigest&&m.rosterBindingSources?.some(x=>x.path===d.ref.path&&x.revision===revision(d));const named=d.get('exhibitionName')===event.eventName&&global.events.filter(e=>e.id!==LEGACY_POS_EVENT_ID&&e.startDate<=day&&day<=e.endDate).length===1;if(!dated&&!named)return false;}
   const exactMetadata=legacyMatch?legacy!:event;
   return !['exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate'].some((field,i)=>{const v=d.get(field);return v&&v!==[exactMetadata.eventName,exactMetadata.venue,exactMetadata.city,exactMetadata.startDate,exactMetadata.endDate][i];});
  }).sort((a,b)=>String(b.get('saleDate')).localeCompare(String(a.get('saleDate')))||a.id.localeCompare(b.id));
  return matches.length?{path:matches[0].ref.path,revision:revision(matches[0])}:null;
 };
 const exactSources=sources.length>0&&sources.every(s=>s.exactScopeText===NEW_YEAR_ONE_TIME_SCOPE)&&sources.length===new Set(sources.map(s=>s.eventId)).size?sources:[];
 for(let i=0;i<chosen.length;i+=20){const chunk=chosen.slice(i,i+20);
  const entries=await Promise.all(chunk.map(async m=>{
   const [profile,g,check]=await Promise.all([tx.get(db.doc('customers/'+m.customerId)),tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(line,m.customerId,m.mobile))),readPhysicalSuppression(db,tx,m,line)]);
   if(!profile.exists||profile.get('status')!=='active'||phone(profile.get('mobile'))!==m.mobile||profile.get('mobileNormalized')&&phone(profile.get('mobileNormalized'))!==m.mobile||!hex(revision(profile)))return {held:'identityHeld' as const};
   const purchase=purchaseFor(m);if(!purchase)return {held:'purchaseHeld' as const};
   if(check.knownStop||check.currentOfferDecline||check.knownWithdrawal)return {held:'suppressed' as const};
   if(!check.storedHistoryComplete||!hex(check.currentProfileEvidenceDigest))return {held:'historyHeld' as const};
   const candidate:NewYearAttestationCandidate={member:m,customerRevision:revision(profile),purchase,suppressionDigest:check.currentProfileEvidenceDigest};
   const grant=g.data() as Grant|undefined,identity:ListIdentity={customerId:m.customerId,mobile:m.mobile,customerRevision:revision(profile),sourceHeld:false};let permission:{kind:'reusable'|'one_time';digest:string;receiptId:string}|null=null;
   if(grant&&hex(grant.receiptId)){const receipt=(await tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+grant.receiptId))).data() as GrantReceipt|undefined;if(reusableGrantValid(grant,receipt,identity,line))permission={kind:'reusable',digest:grant.grantDigest,receiptId:grant.receiptId};}
   // Only an exact prior independently recorded physical proof qualifies, never the
   // previous promised app link. Derived-only membership may require reusable evidence.
   if(!permission&&!m.datedWindowDigest){const source=exactSources.find(s=>s.eventId===m.eventId),event=eventMap.get(m.eventId);if(source&&event){const planned=planPhysicalPaperReview(uid,[event],[source],[m],[check],true),p=planned.proofs[0];if(p&&planned.preview.state==='review_only'){
    const proof=await tx.get(db.doc('whatsappBroadcastPhysicalPaperEvidence/'+p.digest)),v=proof.data();if(v?.digest===p.digest&&v.source==='owner-attested-physical-paper'&&v.ownerUid===uid&&v.customerId===m.customerId&&v.mobile===m.mobile&&v.eventId===m.eventId&&v.eventRevision===m.eventRevision&&v.scopeTextDigest===p.scopeTextDigest&&v.ownerAttestedEveryListedRowMatched===true&&v.ownerAttestedExplicitMarketingScope===true&&v.ownerAttestedKnownOfflineWithdrawalsReviewed===true&&hex(v.receiptId)){const r=await tx.get(db.doc('whatsappBroadcastPhysicalPaperReceipts/'+v.receiptId));if(r.get('uid')===uid&&r.get('source')==='owner-attested-physical-paper')permission={kind:'one_time',digest:p.digest,receiptId:v.receiptId};}
   }}}
   if(!permission)return {held:'permissionHeld' as const,candidate};
   const prior={id:rawHash(uid+':'+input.requestId),phoneNumberId:line} as Campaign,r={recipientHash:rawHash('91'+m.mobile)} as RecipientRecord;
   const already=await newYearOfferRecipientAlreadyAttempted(db,tx,line,r.recipientHash);
   if(already||!await reusablePriorDeliveryAllowed(db,tx,prior,r))return {held:'providerHeld' as const,candidate};
   const eventLabel=eventMap.get(m.eventId)?.eventName;if(typeof eventLabel!=='string'||!eventLabel.trim()||eventLabel.length>120||/[\r\n\t{}]/.test(eventLabel))return {held:'identityHeld' as const,candidate};
   return {row:{member:m,eventLabel,customerRevision:revision(profile),purchase,permission,suppressionDigest:check.currentProfileEvidenceDigest},candidate};
  }));
  for(const x of entries){if('candidate' in x&&x.candidate)attestationCandidates.push(x.candidate);if('held' in x&&x.held){summary[x.held]++;continue;}if('row'in x&&x.row){eligibleRows.push(x.row);if(x.row.permission.kind==='reusable')summary.reusablePermission++;else summary.exactOneTimePermission++;}}
 }
 summary.eligible=eligibleRows.length;return {summary,eligibleRows,attestationCandidates};
}
export async function reviewNewYearExhibitionAudience(db:Firestore,uid:string,claim:string,line:string,input:NewYearAudienceInput){
 const result=await db.runTransaction(tx=>readNewYearExhibitionAudienceCore(db,tx,uid,claim,line,input),{readOnly:true});
 if(!active((await db.doc('users/'+uid).get()).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
 return result.summary;
}
