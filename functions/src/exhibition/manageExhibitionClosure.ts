import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentSnapshot,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {isAutomaticallyClosed} from '../pos/automaticCounterClose.js';
import {isReviewedExhibitionDrawer,matchesCommittedExhibitionAttempt} from '../pos/exhibitionDrawer.js';

const leaders=new Set(['super_admin','owner','manager']);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const revision=(doc:DocumentSnapshot)=>[doc.ref.path,doc.updateTime?.seconds??null,doc.updateTime?.nanoseconds??null];
const qty=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*1e8))&&Math.abs(Math.round(v*1e8)/1e8-v)<1e-9;
type Variance={saleId:string;invoiceNo:string;itemIndex:number;productId:string;productName:string;quantity:number;reviewDigest:string;reviewed:boolean};
function reviewedShift(id:string,s:Record<string,any>,eventId:string){
 if(s.eventId!==eventId)return false;
 if(isAutomaticallyClosed(id,s))return true;
 return isReviewedExhibitionDrawer(id,s,eventId);
}
async function closureSnapshot(db:Firestore,tx:Transaction,event:DocumentSnapshot,eventId:string){
 const e=event.data()!,max=1000,query=(name:string,field:string)=>tx.get(db.collection(name).where(field,'==',eventId).limit(max+1));
 const [control,sales,held,attempts,stock,mirror,shifts,reviews,transfers]=await Promise.all([tx.get(db.doc('exhibitionCashierControls/'+eventId)),query('sales','exhibitionId'),query('exhibitionHeldBills','eventId'),query('exhibitionPosAttempts','eventId'),query('inventoryBatches','exhibitionId'),query('posStockBatches','exhibitionId'),query('cashierShifts','eventId'),query('exhibitionStockVarianceReviews','eventId'),query('warehouseTransfers','sourceEventId')]);
 if([sales,held,attempts,stock,mirror,shifts,reviews,transfers].some(q=>q.size>max))throw new HttpsError('resource-exhausted','Exhibition records exceed safe closing review size. Contact management.');
 const c=control.data(),shiftMap=new Map(shifts.docs.map(d=>[d.id,d.data()]));
 const currentSales=sales.docs.filter(d=>d.get('exhibitionScopeVersion')===1);
 const attemptsById=new Map(attempts.docs.map(d=>[d.id,d.data()])),salesById=new Map(sales.docs.map(d=>[d.id,d.data()]));
 const unsettledSales=currentSales.filter(d=>d.get('channel')!=='exhibition'||!shiftMap.has(String(d.get('cashierShiftId')??''))||!['completed','cancelled'].includes(String(d.get('status')??''))||!matchesCommittedExhibitionAttempt(String(d.get('exhibitionAttemptId')??''),attemptsById.get(String(d.get('exhibitionAttemptId')??'')),d.data(),d.id)).length;
 const pendingHeld=held.docs.filter(d=>!['reheld','completed'].includes(String(d.get('status')??''))).length;
 const pendingAttempts=attempts.docs.filter(d=>d.get('status')==='committed'?!matchesCommittedExhibitionAttempt(d.id,d.data(),salesById.get(String(d.get('saleId')??'')),String(d.get('saleId')??'')):d.get('status')!=='cancelled'||d.get('paymentResolutionConfirmed')!==true).length;
 const pendingShifts=shifts.docs.filter(d=>!reviewedShift(d.id,d.data(),eventId)).length;
 const cashBlocked=control.exists?(c?.eventId!==eventId||c.status!=='closed'||c.activeShiftId!==null||!idOk(c.lastClosedShiftId)||!shiftMap.has(c.lastClosedShiftId)||!reviewedShift(c.lastClosedShiftId,shiftMap.get(c.lastClosedShiftId)!,eventId)):currentSales.length>0||shifts.size>0;
 const mirrors=new Map(mirror.docs.map(d=>[d.id,d.data()]));let stockMismatch=0,stockRemaining=0;
 for(const d of stock.docs){const a=d.data(),b=mirrors.get(d.id);if(!b||!qty(a.remainingQty)||!qty(b.remainingQty)||a.remainingQty!==b.remainingQty||a.productId!==b.productId||a.warehouseId!=='exhibition'||b.warehouseId!=='exhibition'||a.warehouseType!=='exhibition'||b.warehouseType!=='exhibition'){stockMismatch++;}else stockRemaining+=a.remainingQty;mirrors.delete(d.id);}
 stockMismatch+=mirrors.size;
 const reviewMap=new Map(reviews.docs.map(d=>[d.id,d.data()]));
 const variances:Variance[]=[];let malformedVariance=0;
 for(const d of sales.docs){const sale=d.data();if(sale.status!=='completed'||sale.stockFulfilmentStatus==='historical_fulfilled_at_opening')continue;
  const pending=sale.stockFulfilmentStatus==='shortage_pending',items=Array.isArray(sale.items)?sale.items:[];let rows=0;
  for(let i=0;i<items.length;i++){const item=items[i],f=item?.stockFulfilment;if(f?.status!=='shortage_pending'&&!(Number(f?.pendingQuantity)>0))continue;
   if(!qty(f?.pendingQuantity)||f.pendingQuantity<=0||!idOk(item.productId)){malformedVariance++;continue;}
   rows++;const reviewDigest=hash([eventId,revision(d),i,item.productId,f.pendingQuantity]),r=reviewMap.get(reviewDigest);
   variances.push({saleId:d.id,invoiceNo:String(sale.invoiceNo??d.id),itemIndex:i,productId:item.productId,productName:String(item.productName??item.name??item.productId),quantity:f.pendingQuantity,reviewDigest,reviewed:r?.reviewDigest===reviewDigest&&r?.eventId===eventId&&r?.saleId===d.id&&r?.itemIndex===i&&r?.quantity===f.pendingQuantity&&r?.disposition==='physical_variance_acknowledged'});
  }
  if(pending&&!rows)malformedVariance++;
 }
 const openVariances=variances.filter(v=>!v.reviewed).length;
 const returnedToStoreUnits=transfers.docs.reduce((n,d)=>n+(d.get('status')==='completed'&&d.get('toWarehouse')==='store'&&qty(d.get('quantity'))?d.get('quantity'):0),0);
 const beginBlockers=[...(cashBlocked?['Cash drawer is open, unavailable or not settled.']:[]),...(pendingShifts?[`${pendingShifts} drawer(s) require settlement review.`]:[]),...(unsettledSales?[`${unsettledSales} scoped sale(s) have unresolved drawer attribution.`]:[]),...(pendingHeld?[`${pendingHeld} held or unfinished resumed bill(s).`]:[]),...(pendingAttempts?[`${pendingAttempts} prepared/unresolved payment attempt(s).`]:[])];
 const finalBlockers=[...beginBlockers,...(stockMismatch?[`${stockMismatch} inventory/point-of-sale batch projection mismatch(es).`]:[]),...(stockRemaining!==0?[`${stockRemaining} units still assigned to this exhibition. Transfer physical returns to Store.`]:[]),...(openVariances?[`${openVariances} recorded stock shortage line(s) require explicit physical variance review.`]:[]),...(malformedVariance?[`${malformedVariance} malformed shortage record(s) require management review.`]:[])];
 const summary={eventId,status:e.status,activeShifts:shifts.docs.filter(d=>d.get('status')==='open').length,pendingShifts,pendingHeld,pendingAttempts,unsettledSales,stockMismatch,stockRemaining,returnedToStoreUnits,openVariances,malformedVariance,beginBlockers,finalBlockers,variances};
 const versions=[revision(event),revision(control),...([sales,held,attempts,stock,mirror,shifts,reviews,transfers].flatMap(q=>q.docs.map(revision)))].sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
 return {...summary,reviewDigest:hash([summary,versions])};
}
export const manageExhibitionClosure=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,action=d?.action,db=getFirestore();
 if(!d||typeof d!=='object'||Array.isArray(d)||!idOk(d.eventId)||!['preview','beginClosing','finish','reviewVariance'].includes(action))throw new HttpsError('invalid-argument','Choose a valid exhibition closing action.');
 const expected=action==='preview'?'action,eventId':action==='reviewVariance'?'action,eventId,itemIndex,quantity,reason,requestId,reviewDigest,saleId':'action,eventId,requestId,reviewDigest';
 if(Object.keys(d).sort().join(',')!==expected||(action!=='preview'&&(!uuid(d.requestId)||!sha(d.reviewDigest)))||(action==='reviewVariance'&&(!idOk(d.saleId)||!Number.isSafeInteger(d.itemIndex)||d.itemIndex<0||!qty(d.quantity)||d.quantity<=0||typeof d.reason!=='string'||d.reason.trim().length<12||d.reason.trim().length>3000)))throw new HttpsError('invalid-argument','Review exact current exhibition evidence before submitting.');
 const eventRef=db.doc('exhibitionEvents/'+d.eventId),key=action==='preview'?'':hash([uid,d.requestId.toLowerCase()]),receipt=key?db.doc('exhibitionClosureRequests/'+key):null,digest=hash(d);
 return db.runTransaction(async tx=>{
  const [actor,event,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(eventRef),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(actor.get('status')!=='active'||!leaders.has(actor.get('role')))throw new HttpsError('permission-denied','Exhibition management required.');
  if(prior?.exists){if(prior.get('uid')!==uid||prior.get('digest')!==digest)throw new HttpsError('already-exists','Closing request used with different details.');return {...prior.get('result'),replayed:true};}
  const e=event.data();if(!e||e.stockScopeVersion!==1||!['active','closing','closed'].includes(e.status))throw new HttpsError('failed-precondition','This exhibition is not using the event-scoped stock workflow.');
  const review=await closureSnapshot(db,tx,event,d.eventId);
  if(action==='preview')return review;
  if(action==='reviewVariance'){
   if(e.status!=='closing')throw new HttpsError('failed-precondition','Begin exhibition closing before reviewing recorded shortages.');
   const row=review.variances.find(v=>v.saleId===d.saleId&&v.itemIndex===d.itemIndex&&v.quantity===d.quantity&&v.reviewDigest===d.reviewDigest);
   if(!row||row.reviewed)throw new HttpsError('failed-precondition','Shortage evidence changed or is already reviewed; refresh.');
   const stamp=FieldValue.serverTimestamp();
   tx.create(db.doc('exhibitionStockVarianceReviews/'+row.reviewDigest),{...row,eventId:d.eventId,reviewed:true,disposition:'physical_variance_acknowledged',noStockMovement:true,reason:d.reason.trim(),reviewedBy:uid,reviewedAt:stamp});
   const result={saved:true,eventId:d.eventId,reviewDigest:row.reviewDigest};tx.create(receipt!,{uid,digest,result,createdAt:stamp});return result;
  }
  if(review.reviewDigest!==d.reviewDigest)throw new HttpsError('failed-precondition','Exhibition evidence changed; refresh closing review.');
  const blockers=action==='beginClosing'?review.beginBlockers:review.finalBlockers;
  if(blockers.length)throw new HttpsError('failed-precondition',blockers[0],{blockers});
  if(action==='beginClosing'&&e.status!=='active'||action==='finish'&&e.status!=='closing')throw new HttpsError('failed-precondition','Exhibition closing status changed.');
  const stamp=FieldValue.serverTimestamp(),status=action==='beginClosing'?'closing':'closed';
  if(action==='beginClosing')tx.update(eventRef,{status,closingStartedAt:stamp,closingStartedBy:uid,updatedAt:stamp,updatedBy:uid});
  else tx.update(eventRef,{status,closedAt:stamp,closedBy:uid,stockReconciliation:{version:1,status:'completed',totalRemainingUnits:0,returnedToStore:true,returnedToStoreUnits:review.returnedToStoreUnits,reviewedVarianceCount:review.variances.length,reviewDigest:review.reviewDigest,completedBy:uid,completedAt:stamp,noInventoryAdjustment:true},updatedAt:stamp,updatedBy:uid});
  const result={saved:true,eventId:d.eventId,status,reviewDigest:review.reviewDigest};tx.create(receipt!,{uid,digest,result,review,createdAt:stamp});return result;
 });
});
