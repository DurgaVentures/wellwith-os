import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentSnapshot,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {resolveExhibitionForStaff,type EventContext} from '../exhibition/multiExhibitionPolicy.js';
const roles=new Set(['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller']);
const allowed=(u:any)=>u?.status==='active'&&roles.has(u.role);
const idOk=(s:unknown):s is string=>typeof s==='string'&&s.length>0&&s.length<=150&&!s.includes('/')&&s!=='.'&&s!=='..'&&!/^__.*__$/.test(s);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const obj=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const limits:Record<string,number>={customerName:200,customerMobile:40,customerId:150,shippingAddress:1000,shippingCity:200,shippingState:100,shippingPincode:20,shippingPostOffice:200};
type Line={productId:string;qty:number;masterPrice:number;unitPrice:number;isFree:boolean;saleUnit:'pack'|'piece'};
const price=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e7;
// Both the original #166 client writer and saveHeldPosBill use this draft shape.
// Refuse unfamiliar records rather than delete a document with potential posting
// or allocation evidence. Products need not still be active to discard a draft.
const heldKeys=[...Object.keys(limits),'cart','channel','walkInSale','status','createdBy','createdByName','createdAt','updatedAt','updatedBy'].sort().join(',');
const scopedHeldKeys=[...heldKeys.split(','),'eventId'].sort().join(',');
const holdInputKeys=[...Object.keys(limits),'cart','channel','walkInSale'].sort();
const indiaDay=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
function eventAccess(data:any,eventId:string,uid:string,role:string){return data?.stockScopeVersion===1&&resolveExhibitionForStaff([{id:eventId,...data} as EventContext],uid,role,indiaDay(),eventId).eligibleIds.includes(eventId);}
const heldLineKeys='isFree,masterPrice,productId,qty,saleUnit,unitPrice';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
function reviewedDraftVersion(s:DocumentSnapshot){
 if(!s.exists)throw new HttpsError('not-found','This held bill is no longer available. Refresh the list.');
 const d=s.data()!;
 if(d.status!=='held'||![heldKeys,scopedHeldKeys].includes(Object.keys(d).sort().join(','))||(d.eventId!==undefined&&(!idOk(d.eventId)||d.channel!=='exhibition'))||!['store','online','b2b','exhibition'].includes(d.channel)||typeof d.walkInSale!=='boolean'||typeof d.createdBy!=='string'||!d.createdBy||typeof d.createdByName!=='string'||typeof d.updatedBy!=='string'||Object.keys(limits).some(k=>typeof d[k]!=='string')||!Array.isArray(d.cart)||!d.cart.length||d.cart.length>200||d.cart.some((l:unknown)=>!obj(l)||Object.keys(l as object).sort().join(',')!==heldLineKeys)||!s.updateTime)
  throw new HttpsError('failed-precondition','Only a recognized unposted held draft may be discarded. Ask management to review this record.');
 return hash([s.id,s.updateTime.seconds,s.updateTime.nanoseconds]);
}
async function discardHeldDraft(db:Firestore,uid:string,d:any){
 const review=d.action==='reviewDiscard';
 if(Object.keys(d).sort().join(',')!==(review?(d.eventId?'action,eventId,heldBillId':'action,heldBillId'):(d.eventId?'action,eventId,heldBillId,requestId,version':'action,heldBillId,requestId,version'))||(d.eventId!==undefined&&!idOk(d.eventId))||!idOk(d.heldBillId)||(!review&&(!uuid(d.requestId)||typeof d.version!=='string'||!/^[a-f0-9]{64}$/.test(d.version))))throw new HttpsError('invalid-argument','Review the held bill before discarding.');
 const actor=db.collection('users').doc(uid),held=db.collection(d.eventId?'exhibitionHeldBills':'posHeldBills').doc(d.heldBillId);
 if(review)return db.runTransaction(async tx=>{
  const [profile,current]=await Promise.all([tx.get(actor),tx.get(held)]);
  // Deliberately preserve the existing shared-staff discard policy.
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active staff profile required.');
  if(current.get('eventId')!==d.eventId&&(current.get('eventId')!==undefined||d.eventId!==undefined))throw new HttpsError('failed-precondition','Held bill event changed.');
  if(current.get('eventId')&&!(['super_admin','owner','manager'].includes(profile.get('role'))||eventAccess((await tx.get(db.doc('exhibitionEvents/'+current.get('eventId')))).data(),current.get('eventId'),uid,profile.get('role'))))throw new HttpsError('permission-denied','This held bill belongs to another exhibition.');
  return {heldBillId:held.id,version:reviewedDraftVersion(current)};
 });
 const receipt=db.collection('posHeldBillDiscardRequests').doc(hash([uid,d.requestId.toLowerCase()]));
 const digest=hash(['discard',held.id,d.version,...(d.eventId?[d.eventId]:[])]);
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active staff profile required.');
  if(prior.exists){
   const p=prior.data()!;
   if(p.uid!==uid||p.digest!==digest||p.heldBillId!==held.id||p.version!==d.version||p.action!=='discard')throw new HttpsError('already-exists','Discard request already used.');
   return {heldBillId:held.id,discarded:true,replayed:true};
  }
  const current=await tx.get(held);
  if(current.get('eventId')!==d.eventId&&(current.get('eventId')!==undefined||d.eventId!==undefined))throw new HttpsError('failed-precondition','Held bill event changed.');
  if(current.get('eventId')&&!(['super_admin','owner','manager'].includes(profile.get('role'))||eventAccess((await tx.get(db.doc('exhibitionEvents/'+current.get('eventId')))).data(),current.get('eventId'),uid,profile.get('role'))))throw new HttpsError('permission-denied','This held bill belongs to another exhibition.');
  if(reviewedDraftVersion(current)!==d.version)throw new HttpsError('failed-precondition','Held bill changed. Refresh and review again.');
  // Only the explicitly discarded ephemeral draft and a metadata-only receipt.
  // No checkout, stock, payment, invoice, customer or offline-queue mutation.
  tx.delete(held);
  tx.create(receipt,{uid,digest,heldBillId:held.id,version:d.version,action:'discard',createdAt:FieldValue.serverTimestamp()});
  return {heldBillId:held.id,discarded:true,replayed:false};
 });
}
async function claimExhibitionHeld(db:Firestore,uid:string,d:any){
 if(Object.keys(d).sort().join(',')!=='action,eventId,heldBillId,requestId'||!idOk(d.heldBillId)||!idOk(d.eventId)||!uuid(d.requestId))throw new HttpsError('invalid-argument','Choose an original event and held bill.');
 const held=db.doc('exhibitionHeldBills/'+d.heldBillId),receipt=db.doc('posHeldBillClaims/'+hash([uid,d.requestId.toLowerCase()]));
 return db.runTransaction(async tx=>{
  const [actor,event,current,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('exhibitionEvents/'+d.eventId)),tx.get(held),tx.get(receipt)]);
  if(!allowed(actor.data())||!eventAccess(event.data(),d.eventId,uid,actor.get('role')))throw new HttpsError('permission-denied','This exhibition is not assigned or available.');
  if(prior.exists){if(prior.get('uid')!==uid||prior.get('eventId')!==d.eventId||prior.get('heldBillId')!==d.heldBillId)throw new HttpsError('already-exists','Claim request already used.');return {heldBillId:d.heldBillId,eventId:d.eventId,draft:prior.get('draft'),replayed:true};}
  if(!current.exists||current.get('eventId')!==d.eventId||current.get('status')!=='held')throw new HttpsError('failed-precondition','This held bill is no longer available.');
  reviewedDraftVersion(current);const draft=current.data()!;
  // Claim transaction retains immutable audit and same-request recovery.
  tx.update(held,{status:'resumed',claimedBy:uid,claimedAt:FieldValue.serverTimestamp()});
  tx.create(receipt,{uid,eventId:d.eventId,heldBillId:d.heldBillId,draft,createdAt:FieldValue.serverTimestamp()});
  return {heldBillId:d.heldBillId,eventId:d.eventId,draft,replayed:false};
 });
}
async function listHeldForStaff(db:Firestore,uid:string){
 const [actor,rows,scopedRows,events]=await Promise.all([db.doc('users/'+uid).get(),db.collection('posHeldBills').where('status','==','held').limit(1001).get(),db.collection('exhibitionHeldBills').where('status','==','held').limit(1001).get(),db.collection('exhibitionEvents').where('status','==','active').limit(1001).get()]);
 if(!allowed(actor.data()))throw new HttpsError('permission-denied','Active staff profile required.');
 if(rows.size+scopedRows.size>1000||events.size>1000)throw new HttpsError('failed-precondition','Held bill list requires management review.');
 const role=actor.get('role'),managed=['super_admin','owner','manager'].includes(role);
 return {bills:[...rows.docs,...scopedRows.docs].filter(x=>!x.get('eventId')||managed||eventAccess(events.docs.find(e=>e.id===x.get('eventId'))?.data(),x.get('eventId'),uid,role)).map(x=>({id:x.id,...x.data(),createdAtMs:x.get('createdAt')?.toMillis?.()??0}))};
}
// Review-only draft storage, not invoice/payment/stock authority. Discard is
// independently versioned above; resume and legacy rules are unchanged.
export const saveHeldPosBill=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active staff profile required.');
 const d=request.data,b=d?.bill;
 if(obj(d)&&['reviewDiscard','discard'].includes(d.action))return discardHeldDraft(db,uid,d);
 if(obj(d)&&d.action==='claimExhibition')return claimExhibitionHeld(db,uid,d);
 if(obj(d)&&Object.keys(d).join(',')==='action'&&d.action==='listForStaff')return listHeldForStaff(db,uid);
 if(!obj(d)||Object.keys(d).sort().join(',')!=='bill,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(b)||![holdInputKeys.join(','),[...holdInputKeys,'eventId'].sort().join(','),[...holdInputKeys,'eventId','priorHeldId'].sort().join(',')].includes(Object.keys(b).sort().join(','))||(b.eventId!==undefined&&(!idOk(b.eventId)||b.channel!=='exhibition'))||(b.priorHeldId!==undefined&&(!b.eventId||!idOk(b.priorHeldId)))||!['store','online','b2b','exhibition'].includes(b.channel)||typeof b.walkInSale!=='boolean'||!Array.isArray(b.cart)||b.cart.length<1||b.cart.length>200)throw new HttpsError('invalid-argument','Invalid held bill draft.');
 const values=Object.fromEntries(Object.entries(limits).map(([k,n])=>{if(typeof b[k]!=='string'||b[k].length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,b[k]];}));
 if(values.customerId&&!idOk(values.customerId))throw new HttpsError('invalid-argument','Invalid customer reference.');
 const cart:Line[]=b.cart.map((l:any)=>{
  if(!obj(l)||Object.keys(l).sort().join(',')!=='isFree,masterPrice,productId,qty,saleUnit,unitPrice'||!idOk(l.productId)||!Number.isSafeInteger(l.qty)||l.qty<1||l.qty>10000||!price(l.masterPrice)||!price(l.unitPrice)||typeof l.isFree!=='boolean'||(l.isFree&&l.unitPrice!==0)||!['pack','piece'].includes(l.saleUnit))throw new HttpsError('invalid-argument','Invalid held bill line.');
  return {productId:l.productId,qty:l.qty,masterPrice:l.masterPrice,unitPrice:l.unitPrice,isFree:l.isFree,saleUnit:l.saleUnit};
 });
 if(new Set(cart.map(l=>l.productId+':'+l.saleUnit)).size!==cart.length)throw new HttpsError('invalid-argument','Duplicate held cart line.');
 const bill={...values,channel:b.channel,walkInSale:b.walkInSale,cart,...(b.eventId?{eventId:b.eventId}:{})},digest=hash(b.priorHeldId?[bill,b.priorHeldId]:bill),receipt=db.collection('posHeldBillRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),held=db.collection(b.eventId?'exhibitionHeldBills':'posHeldBills').doc();
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  const staff=profile.data();
  if(!allowed(staff))throw new HttpsError('permission-denied','Active staff profile required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest||!idOk(p.heldBillId))throw new HttpsError('already-exists','Held bill request already used.');const existing=await tx.get(db.collection(b.eventId?'exhibitionHeldBills':'posHeldBills').doc(p.heldBillId));return {heldBillId:p.heldBillId,saved:true,replayed:true,available:existing.exists&&existing.data()?.status==='held'};}
  // POS is enabled for all active staff, but telecaller sales operate online only.
  if(staff!.role==='telecaller'&&b.channel!=='online')throw new HttpsError('permission-denied','Telecaller drafts must use the online channel.');
  if(b.eventId&&!eventAccess((await tx.get(db.doc('exhibitionEvents/'+b.eventId))).data(),b.eventId,uid,staff!.role))throw new HttpsError('permission-denied','This exhibition is not available to you.');
  const priorHeld=b.priorHeldId?db.doc('exhibitionHeldBills/'+b.priorHeldId):null;
  if(priorHeld){const last=await tx.get(priorHeld);if(last.get('status')!=='resumed'||last.get('eventId')!==b.eventId||last.get('claimedBy')!==uid)throw new HttpsError('failed-precondition','Original resumed bill is no longer available.');}
  const ids=[...new Set(cart.map(l=>l.productId))],products=new Map<string,FirebaseFirestore.DocumentData>();
  for(const id of ids){const p=(await tx.get(db.collection('products').doc(id))).data();if(!p||p.status!=='active')throw new HttpsError('failed-precondition','A held-bill product is no longer active.');products.set(id,p);}
  for(const line of cart)if(line.saleUnit==='piece'&&(!Number.isInteger(products.get(line.productId)?.piecesPerPack)||Number(products.get(line.productId)?.piecesPerPack)<2))throw new HttpsError('failed-precondition','A product no longer supports piece billing.');
  if(values.customerId&&!(await tx.get(db.collection('customers').doc(values.customerId))).exists)throw new HttpsError('failed-precondition','Selected customer no longer exists. Review the draft.');
  const stamp=FieldValue.serverTimestamp(),createdByName=String(staff?.displayName??staff?.name??staff?.employeeName??'POS staff');
  // Intentionally retain captured draft prices, incomplete customer/shipping details. Checkout must revalidate all of them.
  tx.create(held,{...bill,status:'held',createdBy:uid,createdByName,createdAt:stamp,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,heldBillId:held.id,createdAt:stamp});
  if(priorHeld)tx.update(priorHeld,{status:'reheld',replacementHeldBillId:held.id,reheldAt:stamp});
  return {heldBillId:held.id,saved:true,replayed:false,available:true};
 });
});
