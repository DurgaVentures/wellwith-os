/** Protected source-document batch reader + idempotent consent evidence
 * writer, hard OFF. No provider access. Server-private review collections are
 * default-denied; no client can author their verification flags. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {STORE_COMMUNICATION_COLLECTION,preferenceMobileHash,validStorePreference,parseStoreChoices} from '../customerStore/communicationPreferenceModel.js';
import {readCrmExhibitionRosterSnapshot,type RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {PAPER_BATCH_MAX_ROWS,PAPER_BATCH_WRITE_ENABLED,preparePaperBatchReview,paperReviewReceiptId,paperEvidenceId,type PaperSource,type PaperRow,type CurrentWithdrawal} from './exhibitionBroadcastPaperBatch.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const owner=(d:any)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
const held=(reason:string)=>({preview:{state:'review_required' as const,reason,importEligible:0,marketingEligible:0,sendEnabled:false,phonesExposed:false},evidence:[]});
type PaperBatchRequest={manifest:RosterManifest;documentRefs:string[]};
async function readPaperBatch(db:Firestore,tx:Transaction,uid:string,input:PaperBatchRequest,line:string,now:number){
 if(!input||!Array.isArray(input.documentRefs)||input.documentRefs.length<1||input.documentRefs.length>50||input.documentRefs.some(x=>!id(x))||new Set(input.documentRefs).size!==input.documentRefs.length||!/^\d{1,64}$/.test(line))return held('exact_paper_references_required');
 const roster=await readCrmExhibitionRosterSnapshot(db,tx,uid,input.manifest);
 if(roster.counts.state!=='counts_only'||roster.counts.legacyMappingRequired)return held(roster.counts.state==='counts_only'?'legacy_mapping_review_required':'exact_roster_manifest_required');
 const sources:PaperSource[]=[];let total=0;
 for(const docRef of input.documentRefs){
  const ref=db.doc('whatsappBroadcastPaperSources/'+docRef),head=await tx.get(ref),d=head.data();
  if(!d||d.schema!==1||d.documentRef!==docRef||!id(d.reviewedBy)||!id(d.sourceObjectRef)||!hex(d.documentDigest)||!hex(d.wordingDigest)||!hex(d.rosterDigest)||d.sourceReviewComplete!==true||!Number.isSafeInteger(d.rowCount)||d.rowCount<1||d.rowCount>PAPER_BATCH_MAX_ROWS)return held('paper_source_not_verified');
  const reviewer=await tx.get(db.doc('users/'+d.reviewedBy));if(!owner(reviewer.data()))return held('paper_source_reviewer_inactive');
  const rows=await tx.get(ref.collection('signedRows').limit(PAPER_BATCH_MAX_ROWS+1));
  if(rows.size!==d.rowCount||total+rows.size>PAPER_BATCH_MAX_ROWS)return held('paper_source_incomplete_or_cap');
  total+=rows.size;const signedRows=rows.docs.map(r=>({rowReference:r.id,...r.data()} as PaperRow));
  if(signedRows.some((r,i)=>r.rowReference!==rows.docs[i].id))return held('paper_row_reference_mismatch');
  sources.push({documentRef:docRef,documentDigest:d.documentDigest,eventId:d.eventId,eventRevision:d.eventRevision,scope:d.scope,sourceObjectRef:d.sourceObjectRef,wordingDigest:d.wordingDigest,reviewedBy:d.reviewedBy,sourceReviewComplete:d.sourceReviewComplete,rowCount:d.rowCount,rosterDigest:d.rosterDigest,rows:signedRows});
 }
 const memberKeys=new Set(roster.members.filter(m=>m.active).map(m=>m.eventId+':'+m.customerId+':'+m.mobile)),keys=new Map<string,{customerId:string;mobile:string}>();
 for(const src of sources)for(const r of src.rows)if(id(r.customerId)&&/^[6-9]\d{9}$/.test(r.mobile)&&memberKeys.has(src.eventId+':'+r.customerId+':'+r.mobile))keys.set(r.customerId+':'+r.mobile,{customerId:r.customerId,mobile:r.mobile});
 const withdrawals:CurrentWithdrawal[]=[];
 // Chunked read concurrency; no external provider, no full-conversation scan.
 const candidates=[...keys.values()];for(let i=0;i<candidates.length;i+=20){const results=await Promise.all(candidates.slice(i,i+20).map(async c=>{
  const conversation=hash(line+':91'+c.mobile),ledgerRef=db.doc('whatsappBroadcastWithdrawalReviews/'+hash(c.customerId+':'+c.mobile));
  const [invoiceStop,adStop,preference,ledger,history]=await Promise.all([
   tx.get(db.doc('whatsappInvoiceStops/'+conversation)),tx.get(db.doc('whatsappAdStops/'+conversation)),
   tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+c.customerId)),tx.get(ledgerRef),
   tx.get(db.collection('whatsappConversations/'+conversation+'/messages').where('direction','==','inbound').select('direction','phoneNumberId','waId','wamid','content').limit(101))
  ]);
  const p=preference.data(),l=ledger.data();
  const prefValid=!preference.exists||validStorePreference(p,c.customerId)&&p?.mobileHash===preferenceMobileHash(c.mobile);
  const currentOfferDecline=prefValid&&preference.exists&&parseStoreChoices(p?.choices)?.whatsappOffers===false;
  let knownStop=invoiceStop.exists||adStop.exists,malformed=false;
  for(const message of history.docs){const v=message.data(),t=typeof v.content?.text==='string'?v.content.text.trim().toLowerCase():'';
   if(v.direction!=='inbound'||v.phoneNumberId!==line||v.waId!=='91'+c.mobile||typeof v.wamid!=='string'||message.id!==hash(line+':'+v.wamid)){malformed=true;continue;}
   if(['stop','unsubscribe','stop offers','stop marketing','stop invoices'].includes(t))knownStop=true;
  }
  let reviewed=false;if(l&&l.schema===1&&l.customerId===c.customerId&&l.mobileHash===hash(c.mobile)&&l.line===line&&id(l.reviewedBy)&&hex(l.sourceDigest)&&Number.isSafeInteger(l.reviewedThrough)&&l.reviewedThrough<=now&&now-l.reviewedThrough<=86400000&&l.knownWithdrawalSourcesComplete===true&&l.paperWithdrawalReviewComplete===true&&l.withdrawn===false){reviewed=owner((await tx.get(db.doc('users/'+l.reviewedBy))).data());}
  return {customerId:c.customerId,mobile:c.mobile,historyComplete:reviewed&&prefValid&&!malformed&&history.size<=100,paperWithdrawalReviewComplete:reviewed,knownStop,currentOfferDecline,withdrawn:l?.withdrawn===true,reviewDigest:reviewed?l!.sourceDigest:''};
 }));withdrawals.push(...results);}
 return preparePaperBatchReview({uid,events:roster.events,requestedRefs:input.documentRefs,sources,members:roster.members,withdrawals,complete:true});
}
async function requireOwner(db:Firestore,uid:string){if(!owner((await db.doc('users/'+uid).get()).data()))throw new HttpsError('permission-denied','Active Owner or Super Admin only.');}
export async function previewPaperBatch(db:Firestore,uid:string,input:PaperBatchRequest,line:string,now=Date.now()){
 await requireOwner(db,uid);const result=await db.runTransaction(tx=>readPaperBatch(db,tx,uid,input,line,now),{readOnly:true});await requireOwner(db,uid);return result.preview;
}
/** One review confirmation, exact fresh digest/count, immutable evidence and
 * audit receipt in one transaction. No consent writer is activated today. */
export async function commitPaperBatch(db:Firestore,uid:string,input:PaperBatchRequest,line:string,review:{digest:string;count:number;requestId:string;confirmed:boolean},now=Date.now()){
 await requireOwner(db,uid);
 if(!PAPER_BATCH_WRITE_ENABLED)return {state:'release_disabled',imported:0};
 if(!review||!hex(review.digest)||!id(review.requestId)||review.confirmed!==true||!Number.isSafeInteger(review.count)||review.count<1||review.count>PAPER_BATCH_MAX_ROWS)throw new HttpsError('invalid-argument','Exact reviewed batch required.');
 return db.runTransaction(async tx=>{
  const receipt=db.doc('whatsappBroadcastPaperBatchReceipts/'+paperReviewReceiptId(uid,review.requestId,review.digest)),actor=await tx.get(db.doc('users/'+uid)),prior=await tx.get(receipt);
  if(!owner(actor.data()))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('digest')!==review.digest||prior.get('count')!==review.count||prior.get('uid')!==uid)throw new HttpsError('failed-precondition','Review receipt mismatch.');return {state:'recorded',imported:prior.get('recorded'),duplicate:true};}
  const batch=await readPaperBatch(db,tx,uid,input,line,now);
  if(batch.preview.state!=='review_only'||batch.preview.digest!==review.digest||batch.evidence.length!==review.count||batch.evidence.length>PAPER_BATCH_MAX_ROWS)throw new HttpsError('failed-precondition','Roster, paper source or withdrawal state changed. Review again.');
  const refs=batch.evidence.map(e=>db.doc('whatsappBroadcastPaperEvidence/'+paperEvidenceId(e))),old=await tx.getAll(...refs);
  let recorded=0;for(let i=0;i<batch.evidence.length;i++){const e=batch.evidence[i];if(old[i].exists){if(old[i].get('proofDigest')!==e.proofDigest||old[i].get('customerId')!==e.customerId||old[i].get('eventRevision')!==e.eventRevision||old[i].get('scope')!==e.scope)throw new HttpsError('failed-precondition','Prior proof mismatch.');continue;}tx.create(refs[i],{...e,recordedAt:FieldValue.serverTimestamp(),batchReceiptId:receipt.id});recorded++;}
  tx.create(receipt,{uid,digest:review.digest,count:review.count,recorded,createdAt:FieldValue.serverTimestamp()});return {state:'recorded',imported:recorded,duplicate:false};
 });
}
