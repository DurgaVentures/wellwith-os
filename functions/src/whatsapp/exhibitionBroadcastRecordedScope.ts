/** Reuse a previous exact owner-attested one-time app-link receipt. Resolves
 * source references only on server; never creates evidence or sends. */
import {type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readDatedEventWindow} from './exhibitionBroadcastDatedMembers.js';
import {LEGACY_POS_EVENT_ID} from './exhibitionInstallAudiencePreviewPlan.js';
import {PROMISED_LINK_VERSION,PROMISED_LINK_STATEMENT,validPromisedLink} from './exhibitionBroadcastPromisedLink.js';
import type {RosterManifest} from './exhibitionBroadcastRosterReader.js';
import type {PhysicalInput} from './exhibitionBroadcastPhysicalPaperReader.js';
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const date=(s:unknown):s is string=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s);
const reason=(reason:string)=>({state:'review_required' as const,reason,count:0,sendEnabled:false});
const role=(d:any,c:string)=>d?.status==='active'&&['owner','super_admin'].includes(c)&&d.role===c;
export async function readRecordedBroadcastScope(db:Firestore,uid:string,claim:string,requested:RosterManifest,receiptId?:unknown){
 if(!requested||!['exhibitions_all','exhibitions_selected'].includes(requested.audience)||!Array.isArray(requested.events)||requested.events.length<1||requested.events.length>51||requested.events.some(e=>!e||typeof e.id!=='string'||!hex(e.revision))||new Set(requested.events.map(e=>e.id)).size!==requested.events.length||receiptId!==undefined&&!hex(receiptId))return reason('exact_event_manifest_required');
 return db.runTransaction(async tx=>{
  if(!role((await tx.get(db.doc('users/'+uid))).data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  const global=await readDatedEventWindow(db,tx);if(!global)return reason('exact_event_manifest_required');
  const byId=new Map(global.events.map(e=>[e.id,e]));
  if(requested.events.some(e=>byId.get(e.id)?.revision!==e.revision)||requested.audience==='exhibitions_all'&&requested.events.length!==global.events.length)return reason('exact_event_manifest_required');
  if(requested.audience==='exhibitions_selected'&&requested.events.some(e=>e.id===LEGACY_POS_EVENT_ID))return reason('choose_canonical_exhibition');
  const legacy=global.events.find(e=>e.id===LEGACY_POS_EVENT_ID);let aliasReview;
  if(legacy){const matches=global.events.filter(e=>e.id!==LEGACY_POS_EVENT_ID&&!!legacy.eventName&&!!legacy.venue&&!!legacy.city&&e.eventName===legacy.eventName&&e.venue===legacy.venue&&e.city===legacy.city&&e.startDate===legacy.startDate&&date(e.startDate)&&date(e.endDate)&&date(legacy.endDate)&&e.endDate>=e.startDate&&e.endDate<=legacy.endDate);
   if(matches.length!==1)return reason('exact_legacy_event_review_required');const e=matches[0];
   // Current deterministic same-event candidate only. Existing proof digests
   // must independently match before any recipient qualifies.
   aliasReview={legacyRevision:legacy.revision,targetId:e.id,targetRevision:e.revision,confirmed:true};
  }
  const col=db.collection('whatsappBroadcastPromisedLinkReceipts');
  const receipts=receiptId===undefined?(await tx.get(col.where('uid','==',uid).limit(51))).docs:[await tx.get(col.doc(receiptId as string))];
  if(receipts.length>50)return reason('recorded_owner_evidence_review_required');
  const candidates=receipts.filter(d=>{const v=d.data();return d.exists&&hex(d.id)&&v?.uid===uid&&v.source==='owner-attested-promised-app-link'&&v.statement===PROMISED_LINK_STATEMENT&&v.independentPaperInspection===false&&v.offlineWithdrawalsIndependentlyReviewed===false&&validPromisedLink({version:PROMISED_LINK_VERSION,sourceReferences:v.sourceReferences})&&Number.isSafeInteger(v.count)&&v.count>0&&v.count<=400&&typeof v.reviewedAt?.toMillis==='function';}).sort((a,b)=>b.get('reviewedAt').toMillis()-a.get('reviewedAt').toMillis()||a.id.localeCompare(b.id));
  if(!candidates.length)return reason('recorded_owner_evidence_required');
  const selected=candidates[0],refs=selected.get('sourceReferences') as string[];
  const physical:PhysicalInput={manifest:{audience:'exhibitions_all',events:global.events.map(e=>({id:e.id,revision:e.revision}))},sources:[],promisedLink:{version:PROMISED_LINK_VERSION,sourceReferences:[...refs]},datedRoster:true,...(aliasReview?{aliasReview}:{})};
  return {state:'recorded_scope' as const,physical,receiptId:selected.id,requested:{audience:requested.audience,events:requested.events.map(e=>({id:e.id,revision:e.revision}))}};
 },{readOnly:true});
}
