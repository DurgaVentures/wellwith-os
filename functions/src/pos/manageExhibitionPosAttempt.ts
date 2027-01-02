import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {channelWarehouse,canonicalWarehousePair} from '../inventory/channelWarehouse.js';
import {callableCors} from '../config/cors.js';
import {exhibitionPosRoles,exhibitionManagementRoles,resolveExhibitionForStaff,type EventContext} from '../exhibition/multiExhibitionPolicy.js';
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(s);
const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const exact=(v:any,keys:string)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const active=(v:any)=>v?.status==='active'&&exhibitionPosRoles.has(v.role);
const text=(v:unknown,max:number)=>typeof v==='string'&&v.length<=max;
function intent(d:any){
 if(!exact(d,'amountPaise,bill,drawerId,eventId,heldBillId,paymentConfirmed,paymentMode,requestedSaleDate')||!idOk(d.eventId)||!idOk(d.drawerId)||typeof d.heldBillId!=='string'||!!d.heldBillId&&!idOk(d.heldBillId)||!Number.isSafeInteger(d.amountPaise)||d.amountPaise<0||d.amountPaise>1e10||!text(d.paymentMode,50)||!d.paymentMode||typeof d.paymentConfirmed!=='boolean'||typeof d.requestedSaleDate!=='string'||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(d.requestedSaleDate))throw new HttpsError('invalid-argument','Invalid exhibition checkout intent.');
 const b=d.bill;
 if(!exact(b,'alternateMobile,card,cart,creditDueDate,customerId,customerMobile,customerName,saleDateReason,splitTenders,walkInSale')||typeof b.walkInSale!=='boolean'||!text(b.customerId,150)||!text(b.customerName,200)||!text(b.customerMobile,40)||!text(b.alternateMobile,40)||!text(b.saleDateReason,500)||!text(b.creditDueDate,20)||!Array.isArray(b.cart)||b.cart.length<1||b.cart.length>200||!Array.isArray(b.splitTenders)||b.splitTenders.length>20||!exact(b.card,'approval,last4,provider,rrn,transaction')||Object.values(b.card).some(v=>!text(v,150)))throw new HttpsError('invalid-argument','Invalid exhibition bill snapshot.');
 let total=0;const seen=new Set<string>();
 for(const l of b.cart){
  if(!exact(l,'isFree,masterPrice,productId,qty,saleUnit,unitPrice')||!idOk(l.productId)||!Number.isInteger(l.qty)||l.qty<=0||l.qty>10000||!['piece','pack'].includes(l.saleUnit)||typeof l.isFree!=='boolean'||!Number.isFinite(l.masterPrice)||l.masterPrice<0||l.masterPrice>1e7||!Number.isFinite(l.unitPrice)||l.unitPrice<0||l.unitPrice>1e7||l.isFree&&l.unitPrice!==0||seen.has(l.productId))throw new HttpsError('invalid-argument','Invalid product in exhibition bill.');
  seen.add(l.productId);total+=l.qty*l.unitPrice;
 }
 if(Math.round(total*100)!==d.amountPaise)throw new HttpsError('invalid-argument','Bill amount changed. Review the original payment.');
 for(const t of b.splitTenders)if(!exact(t,'amount,method,reference')||!text(t.method,30)||!text(t.reference,150)||!Number.isFinite(t.amount)||t.amount<0)throw new HttpsError('invalid-argument','Invalid split tender.');
 if(Buffer.byteLength(JSON.stringify(d),'utf8')>150000)throw new HttpsError('resource-exhausted','Exhibition bill is too large for safe checkout recovery.');
 return d;
}
/** Fresh, exact event-only batch and paired POS stock check. Never reserves or
 * mutates stock; the existing invoice transaction rechecks every allocation. */
async function requireSaleableExhibitionStock(db:Firestore,tx:Transaction,v:any){
 const master=(await tx.get(db.doc('businessSettings/warehouseLocations'))).data();
 if(channelWarehouse(master,'exhibition')!=='exhibition')fail('Exhibition warehouse requires review before collecting payment.');
 for(const line of v.bill.cart){
  const product=(await tx.get(db.doc('products/'+line.productId))).data();
  if(!product||product.status!=='active')fail('Original bill product is unavailable; review payment before retrying.');
  const divisor=line.saleUnit==='piece'?product!.piecesPerPack:1;
  if(!Number.isInteger(divisor)||divisor<(line.saleUnit==='piece'?2:1)||divisor>10000)fail('Original bill unit requires review before retrying.');
  const rows=await tx.get(db.collection('inventoryBatches').where('productId','==',line.productId).where('status','==','active'));
  const candidates=rows.docs.filter(b=>b.get('warehouseId')==='exhibition'&&b.get('warehouseType')==='exhibition'&&b.get('exhibitionId')===v.eventId&&Number(b.get('remainingQty'))>0&&(!b.get('expiryDate')||typeof b.get('expiryDate')==='string'&&b.get('expiryDate')>=day()));
  let available=0;
  for(const b of candidates){
   const pos=(await tx.get(db.doc('posStockBatches/'+b.id))).data();
   if(!canonicalWarehousePair(b.data(),pos,'exhibition')||pos?.exhibitionId!==v.eventId)fail('Exhibition stock evidence differs; review stock and original payment before retrying.');
   available+=Number(b.get('remainingQty'));
  }
  const required=line.qty*(line.saleUnit==='piece'?Math.round(100000000/divisor)/100000000:1);
  if(available+0.0000001<required)fail('Insufficient saleable stock at this exhibition. Transfer stock, then retry only the original payment; do not collect again.');
 }
}
/** Existing POS remains the only billing transaction. This callable registers an
 * immutable payment/bill recovery intent and never posts a sale or collects money. */
export const manageExhibitionPosAttempt=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),d=request.data,actor=db.doc('users/'+uid),control=db.doc('exhibitionPosAttemptControls/'+uid);
 if(!d||typeof d!=='object'||Array.isArray(d))throw new HttpsError('invalid-argument','Invalid checkout recovery action.');
 if(d.action==='status'&&(exact(d,'action')||exact(d,'action,requestId')&&uuid(d.requestId)))return db.runTransaction(async tx=>{
  const [p,c]=await Promise.all([tx.get(actor),tx.get(control)]);if(!active(p.data()))throw new HttpsError('permission-denied','Active staff required.');
  const id=d.requestId?'expo_'+hash([uid,d.requestId.toLowerCase()]):c.get('attemptId');if(!id)return {status:'none'};if(!idOk(id))return fail('Checkout recovery requires management review.');
  const a=await tx.get(db.doc('exhibitionPosAttempts/'+id));if(!a.exists&&d.requestId)return {status:'none'};if(!a.exists||a.get('uid')!==uid)return fail('Checkout recovery requires management review.');
  return {attemptId:id,...a.data()};
 });
 if(d.action==='listEventOutstanding'&&exact(d,'action,eventId')&&idOk(d.eventId)){
  const p=await actor.get();if(p.get('status')!=='active'||!exhibitionManagementRoles.has(p.get('role')))throw new HttpsError('permission-denied','Management review required.');
  const rows=await db.collection('exhibitionPosAttempts').where('eventId','==',d.eventId).where('status','==','prepared').limit(101).get();if(rows.size>100)return fail('Too many pending payments. Review the ledger before proceeding.');
  return {attempts:rows.docs.map(a=>({attemptId:a.id,drawerId:a.get('drawerId'),uid:a.get('uid'),amountPaise:a.get('intent.amountPaise'),paymentMode:a.get('intent.paymentMode'),saleDate:a.get('intent.requestedSaleDate')}))};
 }
 if(d.action==='prepare'&&exact(d,'action,intent,requestId')&&uuid(d.requestId)){
  const v=intent(d.intent),fingerprint=hash(v),attemptId='expo_'+hash([uid,d.requestId.toLowerCase()]),attempt=db.doc('exhibitionPosAttempts/'+attemptId);
  return db.runTransaction(async tx=>{
   const [p,c,a,event,drawer,shift]=await Promise.all([tx.get(actor),tx.get(control),tx.get(attempt),tx.get(db.doc('exhibitionEvents/'+v.eventId)),tx.get(db.doc('exhibitionCashierControls/'+v.eventId)),tx.get(db.doc('cashierShifts/'+v.drawerId))]);
   if(!active(p.data()))throw new HttpsError('permission-denied','Active staff required.');
   if(a.exists){if(a.get('uid')!==uid||a.get('fingerprint')!==fingerprint)return fail('This checkout request has different bill details.');
    // A previously recorded paid shortage remains the same immutable payment.
    // Clear its stock-review hold only after fresh paired stock is present.
    if(a.get('status')==='prepared'&&a.get('stockAllocationRequiredVersion')===1&&a.get('stockReviewRequired')===true){
     try{await requireSaleableExhibitionStock(db,tx,v);}catch(err){if(err instanceof HttpsError&&err.code==='failed-precondition')return {attemptId,...a.data(),replayed:true};throw err;}
     tx.update(attempt,{stockReviewRequired:false});return {attemptId,...a.data(),stockReviewRequired:false,replayed:true};
    }return {attemptId,...a.data(),replayed:true};}
   const priorId=c.get('attemptId');
   if(priorId){if(!idOk(priorId))return fail('Checkout recovery requires management review.');const prior=await tx.get(db.doc('exhibitionPosAttempts/'+priorId));if(!prior.exists||prior.get('uid')!==uid||prior.get('status')==='prepared')return fail('Recover your original exhibition payment before starting another bill.');}
   const e=event.data();
   if(!e||e.stockScopeVersion!==1||!resolveExhibitionForStaff([{id:v.eventId,...e} as EventContext],uid,p.get('role'),day(),v.eventId).eligibleIds.includes(v.eventId)||v.requestedSaleDate<e.startDate||v.requestedSaleDate>e.endDate)return fail('Original exhibition is not assigned or open.');
   if(drawer.get('eventId')!==v.eventId||drawer.get('status')!=='open'||drawer.get('activeShiftId')!==v.drawerId||shift.get('status')!=='open'||shift.get('eventId')!==v.eventId||typeof shift.get('cashierUid')!=='string'||!shift.get('cashierUid'))return fail('Original exhibition drawer changed.');
   if(v.heldBillId){const h=await tx.get(db.doc('exhibitionHeldBills/'+v.heldBillId));if(h.get('status')!=='resumed'||h.get('claimedBy')!==uid||h.get('eventId')!==v.eventId)return fail('The resumed bill is not yours or is no longer available.');}
   let stockReviewRequired=false;
   try{await requireSaleableExhibitionStock(db,tx,v);}catch(err){
    // Stock may have sold concurrently after staff physically received payment.
    // Keep an immutable server-side recovery receipt; do not create an invoice
    // or permit a fresh shortage. Unpaid attempts remain rejected.
    if(!(err instanceof HttpsError&&err.code==='failed-precondition')||v.paymentConfirmed!==true||['credit','cod'].includes(String(v.paymentMode).toLowerCase()))throw err;
    stockReviewRequired=true;
   }
   const values={uid,eventId:v.eventId,drawerId:v.drawerId,requestId:d.requestId,fingerprint,intent:v,status:'prepared',stockAllocationRequiredVersion:1,stockReviewRequired};
   tx.create(attempt,{...values,createdAt:FieldValue.serverTimestamp()});tx.set(control,{attemptId,updatedAt:FieldValue.serverTimestamp()});
   return {attemptId,...values,replayed:false};
  });
 }
 if(d.action==='acknowledge'&&exact(d,'action,attemptId')&&idOk(d.attemptId))return db.runTransaction(async tx=>{
  const aRef=db.doc('exhibitionPosAttempts/'+d.attemptId),[p,c,a,sale]=await Promise.all([tx.get(actor),tx.get(control),tx.get(aRef),tx.get(db.doc('sales/'+d.attemptId))]);
  if(!active(p.data())||a.get('uid')!==uid)throw new HttpsError('permission-denied','Original operator required.');
  if(a.get('status')!=='committed'||!sale.exists||sale.get('exhibitionAttemptId')!==d.attemptId||sale.get('invoiceNo')!==a.get('invoiceNo'))return fail('The original checkout is not confirmed; do not collect payment again.');
  if(c.get('attemptId')===d.attemptId)tx.delete(control);
  return {status:'committed',attemptId:d.attemptId,invoiceNo:a.get('invoiceNo')};
 });
 if(d.action==='cancelPrepared'&&exact(d,'action,attemptId,paymentResolutionConfirmed,reason')&&idOk(d.attemptId)&&d.paymentResolutionConfirmed===true&&typeof d.reason==='string'&&d.reason.trim().length>=8&&d.reason.length<=500)return db.runTransaction(async tx=>{
  const ref=db.doc('exhibitionPosAttempts/'+d.attemptId),[p,a,sale]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(db.doc('sales/'+d.attemptId))]);
  if(p.get('status')!=='active'||!exhibitionManagementRoles.has(p.get('role')))throw new HttpsError('permission-denied','Management payment reconciliation required.');
  if(a.get('status')==='cancelled')return {status:'cancelled',attemptId:d.attemptId};
  if(a.get('status')!=='prepared'||sale.exists)return fail('Checkout is already posted or needs review. No cancellation performed.');
  const other=db.doc('exhibitionPosAttemptControls/'+a.get('uid')),c=await tx.get(other);
  tx.update(ref,{status:'cancelled',reason:d.reason.trim(),paymentResolutionConfirmed:true,cancelledBy:uid,cancelledAt:FieldValue.serverTimestamp()});if(c.get('attemptId')===d.attemptId)tx.delete(other);
  return {status:'cancelled',attemptId:d.attemptId};
 });
 throw new HttpsError('invalid-argument','Invalid checkout recovery action.');
});
