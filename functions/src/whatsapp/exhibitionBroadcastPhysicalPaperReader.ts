/** Owner-only explicit detailed physical roster review: counts default;
 * only a deliberate paged request after exact review digest exposes current
 * name/mobile to an authorized owner. No export or provider; attested evidence only. */
import {createHash} from 'node:crypto';
import {type Firestore,type Transaction,type DocumentSnapshot,FieldValue} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {STORE_COMMUNICATION_COLLECTION,preferenceMobileHash,validStorePreference,parseStoreChoices} from '../customerStore/communicationPreferenceModel.js';
import {type RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {readPromisedDatedRoster} from './exhibitionBroadcastDatedMembers.js';
import {planPhysicalPaperReview,confirmPhysicalPaperReview,PHYSICAL_PAPER_WRITES_ENABLED,type PhysicalEventSource} from './exhibitionBroadcastPhysicalPaper.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown)=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const owner=(d:any)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
function version(d:DocumentSnapshot){return d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';}
import {planPromisedLink,validPromisedLink,PROMISED_LINK_STATEMENT,type PromisedLinkAttestation,type PromisedLinkProof} from './exhibitionBroadcastPromisedLink.js';
import type {LegacyAliasReview} from './exhibitionBroadcastLegacyAlias.js';
export type PhysicalInput={manifest:RosterManifest;sources:PhysicalEventSource[];aliasReview?:LegacyAliasReview;promisedLink?:PromisedLinkAttestation;datedRoster?:boolean};
type Input=PhysicalInput;
const held=(reason:string)=>({preview:{state:'review_required' as const,reason,importEligible:0,marketingEligible:0,sendEnabled:false,phonesExposed:false},proofs:[],members:[] as {customerId:string;name:string;mobile:string;eventId:string;eventRevision:string;active:boolean}[]});
async function requireOwner(db:Firestore,uid:string){if(!owner((await db.doc('users/'+uid).get()).data()))throw new HttpsError('permission-denied','Active Owner or Super Admin only.');}
export async function readPhysicalSuppression(db:Firestore,tx:Transaction,c:{customerId:string;mobile:string},line:string){
  const conv=hash(line+':91'+c.mobile),[invoiceStop,adStop,pref,ledger,messages]=await Promise.all([tx.get(db.doc('whatsappInvoiceStops/'+conv)),tx.get(db.doc('whatsappAdStops/'+conv)),tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+c.customerId)),tx.get(db.doc('whatsappBroadcastWithdrawalReviews/'+hash(c.customerId+':'+c.mobile))),tx.get(db.collection('whatsappConversations/'+conv+'/messages').where('direction','==','inbound').select('direction','phoneNumberId','waId','wamid','content').limit(101))]);
  const p=pref.data(),l=ledger.data(),validPref=!pref.exists||validStorePreference(p,c.customerId)&&p?.mobileHash===preferenceMobileHash(c.mobile);
  let knownStop=invoiceStop.exists||adStop.exists,malformed=false;
  for(const m of messages.docs){const v=m.data(),t=typeof v.content?.text==='string'?v.content.text.trim().toLowerCase():'';
   if(v.direction!=='inbound'||v.phoneNumberId!==line||v.waId!=='91'+c.mobile||typeof v.wamid!=='string'||m.id!==hash(line+':'+v.wamid)){malformed=true;continue;}
   if(['stop','unsubscribe','stop offers','stop marketing','stop invoices'].includes(t))knownStop=true;
  }
  const knownWithdrawal=l?.withdrawn===true;
  const validLedger=!ledger.exists||l?.customerId===c.customerId&&l?.mobileHash===hash(c.mobile)&&l?.line===line;
  const currentProfileEvidenceDigest=hash(JSON.stringify([version(invoiceStop),version(adStop),version(pref),version(ledger),messages.docs.map(version).sort()]));
  return {customerId:c.customerId,mobile:c.mobile,knownStop,currentOfferDecline:validPref&&pref.exists&&parseStoreChoices(p?.choices)?.whatsappOffers===false,storedHistoryComplete:validPref&&validLedger&&!malformed&&messages.size<=100,knownWithdrawal,currentProfileEvidenceDigest};
}
export async function readPhysical(db:Firestore,tx:Transaction,uid:string,input:Input,line:string,details=false){
 if(!input||!Array.isArray(input.sources)||(!input.promisedLink&&input.sources.length<1)||input.sources.length>50||input.promisedLink&&(!validPromisedLink(input.promisedLink)||input.sources.length!==0)||!/^\d{1,64}$/.test(line))return held('exact_physical_source_required');
 if(input.datedRoster===true&&!input.promisedLink)return held('dated_roster_requires_promised_link');
 const roster=await readPromisedDatedRoster(db,tx,uid,input);
 if(roster.counts.state!=='counts_only'||roster.counts.legacyMappingRequired)return held(roster.counts.state==='counts_only'?'legacy_mapping_review_required':'exact_roster_manifest_required');
 if(roster.members.length>400)return held('physical_review_cap');
 const unique=new Map<string,{customerId:string;mobile:string}>();for(const m of roster.members)if(m.active)unique.set(m.customerId+':'+m.mobile,{customerId:m.customerId,mobile:m.mobile});
 const checks=[];const candidates=[...unique.values()];
 for(let i=0;i<candidates.length;i+=20){checks.push(...await Promise.all(candidates.slice(i,i+20).map(async c=>{
  return readPhysicalSuppression(db,tx,c,line);
 }))); }
 const result=input.promisedLink?planPromisedLink(uid,roster.events,input.promisedLink,roster.members,checks,true):planPhysicalPaperReview(uid,roster.events,input.sources,roster.members,checks,true);
 return {...result,preview:{...result.preview,...(input.promisedLink&&input.datedRoster===true&&'derivedDateCandidates' in roster.counts?{derivedDateCandidates:roster.counts.derivedDateCandidates}:{})},members:roster.members};
}
export async function previewPhysicalPaper(db:Firestore,uid:string,input:Input,line:string){
 await requireOwner(db,uid);const result=await db.runTransaction(tx=>readPhysical(db,tx,uid,input,line),{readOnly:true});await requireOwner(db,uid);return result.preview;
}
export async function readPhysicalPaperRosterPage(db:Firestore,uid:string,input:Input,line:string,digest:string,page:number){
 await requireOwner(db,uid);if(!hex(digest)||!Number.isSafeInteger(page)||page<1||page>16)throw new HttpsError('invalid-argument','Exact preview and page required.');
 const result=await db.runTransaction(async tx=>{const r=await readPhysical(db,tx,uid,input,line,true);if(r.preview.state!=='review_only'||r.preview.digest!==digest)throw new HttpsError('failed-precondition','Physical review changed. Refresh preview.');
  const members=new Map(r.members.map(m=>[m.eventId+':'+m.customerId+':'+m.mobile,m]));
  const rows=r.proofs.map(p=>({eventId:p.eventId,eventRevision:p.eventRevision,customerId:p.customerId,name:members.get(p.eventId+':'+p.customerId+':'+p.mobile)?.name??'',mobile:p.mobile})).sort((a,b)=>a.eventId.localeCompare(b.eventId)||a.customerId.localeCompare(b.customerId));
  return {digest,page,pageSize:25,total:rows.length,rows:rows.slice((page-1)*25,page*25)};
 },{readOnly:true});await requireOwner(db,uid);return result;
}
export async function commitPhysicalPaper(db:Firestore,uid:string,claim:string,input:Input,line:string,review:{digest:string;count:number;requestId:string;scopeConfirmed:boolean;everyListedRowMatched:boolean;allKnownOfflineWithdrawalsReviewed:boolean}){
 await requireOwner(db,uid);if(input.promisedLink)throw new HttpsError('invalid-argument','Use the one-time promised link review.');if(!PHYSICAL_PAPER_WRITES_ENABLED)return {state:'release_disabled',imported:0};
 if(!review||!id(review.requestId)||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>400||review.scopeConfirmed!==true||review.everyListedRowMatched!==true||review.allKnownOfflineWithdrawalsReviewed!==true)throw new HttpsError('invalid-argument','Exact review required.');
 return db.runTransaction(async tx=>{
  const receipt=db.doc('whatsappBroadcastPhysicalPaperReceipts/'+hash(uid+':'+review.requestId)),[actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(receipt)]);
  if(!owner(actor.data())||actor.get('role')!==claim)throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('digest')!==review.digest||prior.get('count')!==review.count||prior.get('uid')!==uid)throw new HttpsError('failed-precondition','Review request already used.');return {state:'recorded',imported:prior.get('recorded'),duplicate:true,sendEnabled:false};}
  const fresh=await readPhysical(db,tx,uid,input,line);if(!confirmPhysicalPaperReview(review,fresh))throw new HttpsError('failed-precondition','Exact review changed or confirmation incomplete.');
  const refs=fresh.proofs.map(p=>db.doc('whatsappBroadcastPhysicalPaperEvidence/'+p.digest)),old=await tx.getAll(...refs);let imported=0;
  for(let i=0;i<refs.length;i++){const p=fresh.proofs[i];if(old[i].exists){if(old[i].get('digest')!==p.digest)throw new HttpsError('failed-precondition','Existing evidence mismatch.');continue;}tx.create(refs[i],{...p,reviewedAt:FieldValue.serverTimestamp(),receiptId:receipt.id,ownerAttestedEveryListedRowMatched:true,ownerAttestedExplicitMarketingScope:true,ownerAttestedKnownOfflineWithdrawalsReviewed:true});imported++;}
  tx.create(receipt,{uid,digest:review.digest,count:review.count,recorded:imported,source:'owner-attested-physical-paper',reviewedAt:FieldValue.serverTimestamp()});return {state:'recorded',imported,duplicate:false,sendEnabled:false};
 });
}

/** Owner statement, not independently verified paper/infinite permission. Only
 * exact current roster and known recorded suppression are checked. */
export async function commitPromisedLink(db:Firestore,uid:string,claim:string,input:Input,line:string,review:{digest:string;count:number;requestId:string;statementConfirmed:boolean}){
 await requireOwner(db,uid);
 if(!validPromisedLink(input.promisedLink)||!review||!id(review.requestId)||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>400||review.statementConfirmed!==true)throw new HttpsError('invalid-argument','Exact promised link review required.');
 return db.runTransaction(async tx=>{
  const receipt=db.doc('whatsappBroadcastPromisedLinkReceipts/'+hash(uid+':'+review.requestId)),[actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(receipt)]);
  if(!owner(actor.data())||actor.get('role')!==claim)throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('uid')!==uid||prior.get('digest')!==review.digest||prior.get('count')!==review.count)throw new HttpsError('failed-precondition','Review request already used.');return {state:'recorded',imported:prior.get('recorded'),duplicate:true,sendEnabled:false};}
  const fresh=await readPhysical(db,tx,uid,input,line);if(fresh.preview.state!=='review_only'||fresh.preview.digest!==review.digest||fresh.preview.importEligible!==review.count||fresh.proofs.some(p=>p.source!=='owner-attested-promised-app-link'))throw new HttpsError('failed-precondition','Exact promised link review changed.');
  const proofs=fresh.proofs as PromisedLinkProof[],refs=proofs.map(p=>db.doc('whatsappBroadcastPromisedLinkEvidence/'+p.digest)),old=await tx.getAll(...refs);let imported=0;
  for(let i=0;i<refs.length;i++){const p=proofs[i];if(old[i].exists){if(old[i].get('digest')!==p.digest)throw new HttpsError('failed-precondition','Existing evidence mismatch.');continue;}tx.create(refs[i],{...p,reviewedAt:FieldValue.serverTimestamp(),receiptId:receipt.id,ownerAttestedPromisedLink:true});imported++;}
  tx.create(receipt,{uid,source:'owner-attested-promised-app-link',digest:review.digest,count:review.count,recorded:imported,statement:PROMISED_LINK_STATEMENT,sourceReferences:input.promisedLink!.sourceReferences,independentPaperInspection:false,offlineWithdrawalsIndependentlyReviewed:false,reviewedAt:FieldValue.serverTimestamp()});
  return {state:'recorded',imported,duplicate:false,sendEnabled:false};
 });
}
