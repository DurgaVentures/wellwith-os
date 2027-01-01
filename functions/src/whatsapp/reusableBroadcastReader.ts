/** Private owner paper-review and audience re-review. No supplied mobile. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {resolveListBroadcastAudience} from '../customerLists/manageCustomerLists.js';
import {manualListReceiptId,planManualListPermission,OWNER_MANUAL_BATCH_LIMIT,OWNER_MANUAL_LIST_STATEMENT} from './ownerManualListAttestationModel.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {grantKey,planReusablePaperScope,reusableRecipient,REUSABLE_MARKETING_ENABLED,type PaperScope,type Grant,type GrantReceipt,type ExhibitionBinding,type Template} from './reusableBroadcastModel.js';
const hash=(s:unknown)=>createHash('sha256').update(JSON.stringify(s)).digest('hex');
const rawHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const rev=(s:DocumentSnapshot)=>s.updateTime?rawHash(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const grants='whatsappReusableMarketingGrants',receipts='whatsappReusableMarketingScopeReceipts';
export type ListBinding={filter:unknown;revision:string;campaignId?:string;digest:string};
export type PaperInput={list:ListBinding;reviewedCustomerIds:string[];paper:PaperScope;requestId:string;explicitFutureOffers:true;everyRowMatched:true;knownOfflineWithdrawalsReviewed:true};
const active=(d:any,claim:string)=>d?.status==='active'&&['owner','super_admin'].includes(claim)&&d.role===claim;
function fail(msg:string):never{throw new HttpsError('failed-precondition',msg);}
export async function resolveExactList(db:Firestore,tx:Transaction,uid:string,claim:string,list:ListBinding){
 if(!list||!hex(list.digest))fail('Exact current list review required.');const a=await resolveListBroadcastAudience(db,tx,uid,claim,list.filter,list.revision,list.campaignId);
 if(a.digest!==list.digest)fail('The selected audience changed. Refresh the list.');return a;
}
/** Source campaign attribution or uniquely latest exact completed sale; no date-only assignment. */
async function readEvents(db:Firestore,tx:Transaction,a:Awaited<ReturnType<typeof resolveExactList>>){
 const found=new Map<string,ExhibitionBinding>(),conflict=new Set<string>();
 function add(customerId:string,event:ExhibitionBinding){const old=found.get(customerId);if(old&&old.id!==event.id){conflict.add(customerId);found.delete(customerId);}else if(!conflict.has(customerId))found.set(customerId,event);}
 const events=await tx.get(db.collection('exhibitionEvents').limit(51));if(events.size>50)return found;
 const eventMap=new Map(events.docs.filter(d=>id(d.id)&&hex(rev(d))&&typeof d.get('eventName')==='string'&&d.get('eventName').trim()===d.get('eventName')&&d.get('eventName').length<=120&&!/[\r\n\t{}]/.test(d.get('eventName'))).map(d=>[d.id,{id:d.id,revision:rev(d),label:d.get('eventName') as string}]));
 const byCustomer=new Map(a.identities.map(r=>[r.customerId,r]));
 if(a.campaignId){const cr=db.doc('whatsappBroadcastCampaigns/'+a.campaignId),rows=await tx.get(cr.collection('recipients').limit(5001));if(rows.size>5000)return found;
  for(const d of rows.docs){const r=byCustomer.get(d.get('customerId')),e=eventMap.get(d.get('eventId'));if(!r||!e||r.mobile!==d.get('mobile')||e.revision!==d.get('eventRevision')||e.label!==d.get('eventLabel')||!hex(rev(d)))continue;add(r.customerId,{...e,sourceDigest:hash(['recorded-campaign-event-v1',a.campaignId,d.id,rev(d)]),sourcePath:d.ref.path,sourceRevision:rev(d)});}return found;
 }
 const sales=await tx.get(db.collection('sales').where('channel','==','exhibition').select('customerId','customerMobile','exhibitionId','exhibitionName','saleDate','status','channel','transactionChannel').limit(5001));if(sales.size>5000)return found;
 const normal=(x:unknown)=>typeof x==='string'&&/^[+0-9 ()-]+$/.test(x.trim())?x.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
 const candidate=new Map<string,{date:string;event:ExhibitionBinding}[]>();
 for(const d of sales.docs){const r=byCustomer.get(d.get('customerId')),e=eventMap.get(d.get('exhibitionId')),date=d.get('saleDate');if(!r||!e||d.get('status')!=='completed'||d.get('channel')!=='exhibition'||d.get('transactionChannel')&&d.get('transactionChannel')!=='exhibition'||normal(d.get('customerMobile'))!==r.mobile||typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||d.get('exhibitionName')&&d.get('exhibitionName')!==e.label||!hex(rev(d)))continue;const list=candidate.get(r.customerId)??[];list.push({date,event:{...e,sourceDigest:hash(['exact-completed-exhibition-sale-v1',d.id,rev(d)]),sourcePath:d.ref.path,sourceRevision:rev(d)}});candidate.set(r.customerId,list);}
 for(const [customerId,entries] of candidate){entries.sort((x,y)=>y.date.localeCompare(x.date)||x.event.sourceDigest.localeCompare(y.event.sourceDigest));const latest=entries.filter(e=>e.date===entries[0].date);if(new Set(latest.map(e=>e.event.id)).size===1)add(customerId,latest[0].event);}return found;
}
async function readPaperPlan(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,input:PaperInput){
 const a=await resolveExactList(db,tx,uid,claim,input.list);if(!Array.isArray(input.reviewedCustomerIds)||input.reviewedCustomerIds.length<1||input.reviewedCustomerIds.length>400||input.reviewedCustomerIds.some(x=>!id(x))||new Set(input.reviewedCustomerIds).size!==input.reviewedCustomerIds.length)fail('Select the actual signed paper records, up to 400.');
 const wanted=new Set(input.reviewedCustomerIds),rows=a.identities.filter(r=>wanted.has(r.customerId));if(rows.length!==wanted.size)fail('Selected paper roster changed.');
 const suppression=[];for(let i=0;i<rows.length;i+=20)suppression.push(...await Promise.all(rows.slice(i,i+20).map(r=>readPhysicalSuppression(db,tx,r,line))));
 return {a,plan:planReusablePaperScope(uid,line,input.requestId,input.paper,rows,suppression,{explicitFutureOffers:input.explicitFutureOffers,everyRowMatched:input.everyRowMatched,knownOfflineWithdrawalsReviewed:input.knownOfflineWithdrawalsReviewed})};
}
export async function reviewReusablePaper(db:Firestore,uid:string,claim:string,line:string,input:PaperInput){const {plan}=await db.runTransaction(tx=>readPaperPlan(db,tx,uid,claim,line,input),{readOnly:true});return {state:'review_only',reviewDigest:plan.reviewDigest,count:plan.grants.length,held:plan.held,sendEnabled:false,writeEnabled:REUSABLE_MARKETING_ENABLED};}
export async function recordReusablePaperCore(db:Firestore,uid:string,claim:string,line:string,input:PaperInput,review:{confirmed:boolean;digest:string;count:number}){
 if(!review||review.confirmed!==true||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>400||!id(input?.requestId))fail('Exact paper review required.');
 const rid=hash(['reusable-paper-receipt-v1',uid,input.requestId]),ref=db.doc(receipts+'/'+rid);
 return db.runTransaction(async tx=>{const [actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);if(!active(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('reviewDigest')!==review.digest||prior.get('reviewedCount')!==review.count||prior.get('reviewedBy')!==uid)fail('Paper review request already used.');return {state:'recorded',count:review.count,duplicate:true,sendEnabled:false};}
  const {a,plan}=await readPaperPlan(db,tx,uid,claim,line,input);if(plan.reviewDigest!==review.digest||plan.grants.length!==review.count||plan.receipt.receiptId!==rid)fail('Signed paper review changed.');
  const byId=new Map(a.identities.map(r=>[r.customerId,r]));const refs=plan.grants.map(g=>db.doc(grants+'/'+grantKey(line,g.customerId,byId.get(g.customerId)!.mobile))),old=await tx.getAll(...refs);
  if(old.some(d=>d.exists))fail('Some records already have a reusable grant; select only new exact signed records.');
  tx.create(ref,{...plan.receipt,reviewDigest:plan.reviewDigest,recordedAt:FieldValue.serverTimestamp()});for(let i=0;i<refs.length;i++)tx.create(refs[i],plan.grants[i]);
  return {state:'recorded',count:review.count,duplicate:false,sendEnabled:false};});
}
export async function recordReusablePaper(...args:Parameters<typeof recordReusablePaperCore>){if(!REUSABLE_MARKETING_ENABLED)return {state:'release_disabled',count:0,sendEnabled:false};return recordReusablePaperCore(...args);}
export async function prepareReusableAudience(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,list:ListBinding,template:Template){
 const a=await resolveExactList(db,tx,uid,claim,list);if(a.identities.length>400)fail('Choose a narrower list: at most 400 current identities.');if(!a.identities.length)return {a,rows:[],held:0};
 const events=template.mapping==='exhibition_name'?await readEvents(db,tx,a):new Map<string,ExhibitionBinding>();
 const grantDocs=await tx.getAll(...a.identities.map(r=>db.doc(grants+'/'+grantKey(line,r.customerId,r.mobile))));
 const rids=[...new Set(grantDocs.map(d=>d.get('receiptId')).filter(hex))];const receiptDocs=rids.length?await tx.getAll(...rids.map(rid=>db.doc(receipts+'/'+rid))):[];const receiptMap=new Map(receiptDocs.map(d=>[d.id,d.data() as GrantReceipt|undefined]));
 const rows:NonNullable<ReturnType<typeof reusableRecipient>>[]=[];let held=0;
 for(let i=0;i<a.identities.length;i+=20){const chunk=a.identities.slice(i,i+20),checks=await Promise.all(chunk.map(r=>readPhysicalSuppression(db,tx,r,line)));for(let j=0;j<chunk.length;j++){const r=chunk[j],g=grantDocs[i+j].data() as Grant|undefined,fresh=reusableRecipient(r,line,g,g?receiptMap.get(g.receiptId):undefined,checks[j],template,events.get(r.customerId));if(fresh)rows.push(fresh);else held++;}}
 return {a,rows,held};
}
export async function reusablePaperRosterPage(db:Firestore,uid:string,claim:string,line:string,list:ListBinding,page:number){
 if(!Number.isSafeInteger(page)||page<1||page>16)fail('Select an exact review page.');return db.runTransaction(async tx=>{const a=await resolveExactList(db,tx,uid,claim,list);if(a.identities.length>400)fail('Choose a narrower list: up to 400 identities.');if(page>Math.max(1,Math.ceil(a.identities.length/25)))fail('Review page unavailable.');const selected=a.identities.slice((page-1)*25,page*25),customers=selected.length?await tx.getAll(...selected.map(r=>db.doc('customers/'+r.customerId))):[],existing=selected.length?await tx.getAll(...selected.map(r=>db.doc(grants+'/'+grantKey(line,r.customerId,r.mobile)))):[];return {page,pageSize:25,total:a.identities.length,rows:selected.map((r,i)=>({customerId:r.customerId,name:String(customers[i].get('name')??'').slice(0,150),mobile:r.mobile,alreadyRecorded:existing[i].exists,sourceHeld:r.sourceHeld})),writeEnabled:REUSABLE_MARKETING_ENABLED};},{readOnly:true});
}

/** A bounded exact partition of the sorted, server-resolved saved list.
 * The user's attestation covers only these current identities, never future
 * list members. Existing grants are retained, known suppression stays held. */
export type ManualListInput={list:ListBinding;requestId:string;partition:number;confirmed:true};
async function readManualListPlan(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,input:ManualListInput){
 if(!input||!id(input.requestId)||input.confirmed!==true||!Number.isSafeInteger(input.partition)||input.partition<1||input.partition>5)fail('Select an exact confirmed manual permission batch.');
 const a=await resolveExactList(db,tx,uid,claim,input.list);
 if(a.identities.length>1000)fail('Choose a narrower list: at most 1000 current identities.');
 const total=a.identities.length,partitions=Math.ceil(total/OWNER_MANUAL_BATCH_LIMIT);
 if(input.partition>partitions)fail('Selected manual permission batch changed.');
 const rows=a.identities.slice((input.partition-1)*OWNER_MANUAL_BATCH_LIMIT,input.partition*OWNER_MANUAL_BATCH_LIMIT);
 const current=await tx.getAll(...rows.map(r=>db.doc(grants+'/'+grantKey(line,r.customerId,r.mobile))));
 const suppression=[];for(let i=0;i<rows.length;i+=20)suppression.push(...await Promise.all(rows.slice(i,i+20).map(r=>readPhysicalSuppression(db,tx,r,line))));
 const existing=new Set(rows.filter((_,i)=>current[i].exists).map(r=>r.customerId));
 return {rows,total,partitions,plan:planManualListPermission(uid,line,input.requestId,a.digest,rows,suppression,existing,input.confirmed)};
}
export async function reviewManualListPermission(db:Firestore,uid:string,claim:string,line:string,input:ManualListInput){
 const {rows,total,partitions,plan}=await db.runTransaction(tx=>readManualListPlan(db,tx,uid,claim,line,input),{readOnly:true});
 return {state:'review_only',reviewDigest:plan.reviewDigest,count:plan.grants.length,held:plan.held,alreadyRecorded:plan.alreadyRecorded,reviewed:rows.length,total,partitions,partition:input.partition,statement:OWNER_MANUAL_LIST_STATEMENT,writeEnabled:REUSABLE_MARKETING_ENABLED,sendEnabled:false};
}
export async function recordManualListPermission(db:Firestore,uid:string,claim:string,line:string,input:ManualListInput,review:{confirmed:boolean;digest:string;count:number}){
 if(!REUSABLE_MARKETING_ENABLED)return {state:'release_disabled',count:0,sendEnabled:false};
 if(!input||!id(input.requestId)||input.confirmed!==true||!review||review.confirmed!==true||!hex(review.digest)||!Number.isSafeInteger(review.count)||review.count<1||review.count>OWNER_MANUAL_BATCH_LIMIT)fail('Exact owner manual permission review required.');
 const rid=manualListReceiptId(uid,input.requestId),ref=db.doc(receipts+'/'+rid);
 return db.runTransaction(async tx=>{
  const [actor,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(ref)]);
  if(!active(actor.data(),claim))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(prior.exists){if(prior.get('reviewDigest')!==review.digest||prior.get('reviewedCount')!==review.count||prior.get('reviewedBy')!==uid)fail('Manual permission review request already used.');return {state:'recorded',count:review.count,duplicate:true,sendEnabled:false};}
  const {rows,plan}=await readManualListPlan(db,tx,uid,claim,line,input);
  if(plan.reviewDigest!==review.digest||plan.grants.length!==review.count||plan.receipt.receiptId!==rid)fail('Manual permission review changed. Refresh the exact list.');
  const byId=new Map(rows.map(r=>[r.customerId,r]));
  const refs=plan.grants.map(g=>db.doc(grants+'/'+grantKey(line,g.customerId,byId.get(g.customerId)!.mobile)));
  const old=await tx.getAll(...refs);if(old.some(d=>d.exists))fail('Existing permission changed; review this batch again.');
  tx.create(ref,{...plan.receipt,reviewDigest:plan.reviewDigest,recordedAt:FieldValue.serverTimestamp()});
  for(let i=0;i<refs.length;i++)tx.create(refs[i],plan.grants[i]);
  return {state:'recorded',count:review.count,duplicate:false,sendEnabled:false};
 });
}
