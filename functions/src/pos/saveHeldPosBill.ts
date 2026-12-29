import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentSnapshot,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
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
const heldLineKeys='isFree,masterPrice,productId,qty,saleUnit,unitPrice';
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
function reviewedDraftVersion(s:DocumentSnapshot){
 if(!s.exists)throw new HttpsError('not-found','This held bill is no longer available. Refresh the list.');
 const d=s.data()!;
 if(d.status!=='held'||Object.keys(d).sort().join(',')!==heldKeys||!['store','online','b2b','exhibition'].includes(d.channel)||typeof d.walkInSale!=='boolean'||typeof d.createdBy!=='string'||!d.createdBy||typeof d.createdByName!=='string'||typeof d.updatedBy!=='string'||Object.keys(limits).some(k=>typeof d[k]!=='string')||!Array.isArray(d.cart)||!d.cart.length||d.cart.length>200||d.cart.some((l:unknown)=>!obj(l)||Object.keys(l as object).sort().join(',')!==heldLineKeys)||!s.updateTime)
  throw new HttpsError('failed-precondition','Only a recognized unposted held draft may be discarded. Ask management to review this record.');
 return hash([s.id,s.updateTime.seconds,s.updateTime.nanoseconds]);
}
async function discardHeldDraft(db:Firestore,uid:string,d:any){
 const review=d.action==='reviewDiscard';
 if(Object.keys(d).sort().join(',')!==(review?'action,heldBillId':'action,heldBillId,requestId,version')||!idOk(d.heldBillId)||(!review&&(!uuid(d.requestId)||typeof d.version!=='string'||!/^[a-f0-9]{64}$/.test(d.version))))throw new HttpsError('invalid-argument','Review the held bill before discarding.');
 const actor=db.collection('users').doc(uid),held=db.collection('posHeldBills').doc(d.heldBillId);
 if(review)return db.runTransaction(async tx=>{
  const [profile,current]=await Promise.all([tx.get(actor),tx.get(held)]);
  // Deliberately preserve the existing shared-staff discard policy.
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active staff profile required.');
  return {heldBillId:held.id,version:reviewedDraftVersion(current)};
 });
 const receipt=db.collection('posHeldBillDiscardRequests').doc(hash([uid,d.requestId.toLowerCase()]));
 const digest=hash(['discard',held.id,d.version]);
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Active staff profile required.');
  if(prior.exists){
   const p=prior.data()!;
   if(p.uid!==uid||p.digest!==digest||p.heldBillId!==held.id||p.version!==d.version||p.action!=='discard')throw new HttpsError('already-exists','Discard request already used.');
   return {heldBillId:held.id,discarded:true,replayed:true};
  }
  const current=await tx.get(held);
  if(reviewedDraftVersion(current)!==d.version)throw new HttpsError('failed-precondition','Held bill changed. Refresh and review again.');
  // Only the explicitly discarded ephemeral draft and a metadata-only receipt.
  // No checkout, stock, payment, invoice, customer or offline-queue mutation.
  tx.delete(held);
  tx.create(receipt,{uid,digest,heldBillId:held.id,version:d.version,action:'discard',createdAt:FieldValue.serverTimestamp()});
  return {heldBillId:held.id,discarded:true,replayed:false};
 });
}
// Review-only draft storage, not invoice/payment/stock authority. Discard is
// independently versioned above; resume and legacy rules are unchanged.
export const saveHeldPosBill=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active staff profile required.');
 const d=request.data,b=d?.bill;
 if(obj(d)&&['reviewDiscard','discard'].includes(d.action))return discardHeldDraft(db,uid,d);
 if(!obj(d)||Object.keys(d).sort().join(',')!=='bill,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!obj(b)||Object.keys(b).sort().join(',')!==[...Object.keys(limits),'cart','channel','walkInSale'].sort().join(',')||!['store','online','b2b','exhibition'].includes(b.channel)||typeof b.walkInSale!=='boolean'||!Array.isArray(b.cart)||b.cart.length<1||b.cart.length>200)throw new HttpsError('invalid-argument','Invalid held bill draft.');
 const values=Object.fromEntries(Object.entries(limits).map(([k,n])=>{if(typeof b[k]!=='string'||b[k].length>n)throw new HttpsError('invalid-argument','Invalid '+k+'.');return [k,b[k]];}));
 if(values.customerId&&!idOk(values.customerId))throw new HttpsError('invalid-argument','Invalid customer reference.');
 const cart:Line[]=b.cart.map((l:any)=>{
  if(!obj(l)||Object.keys(l).sort().join(',')!=='isFree,masterPrice,productId,qty,saleUnit,unitPrice'||!idOk(l.productId)||!Number.isSafeInteger(l.qty)||l.qty<1||l.qty>10000||!price(l.masterPrice)||!price(l.unitPrice)||typeof l.isFree!=='boolean'||(l.isFree&&l.unitPrice!==0)||!['pack','piece'].includes(l.saleUnit))throw new HttpsError('invalid-argument','Invalid held bill line.');
  return {productId:l.productId,qty:l.qty,masterPrice:l.masterPrice,unitPrice:l.unitPrice,isFree:l.isFree,saleUnit:l.saleUnit};
 });
 if(new Set(cart.map(l=>l.productId+':'+l.saleUnit)).size!==cart.length)throw new HttpsError('invalid-argument','Duplicate held cart line.');
 const bill={...values,channel:b.channel,walkInSale:b.walkInSale,cart},digest=hash(bill),receipt=db.collection('posHeldBillRequests').doc(hash(uid+':'+d.requestId.toLowerCase())),held=db.collection('posHeldBills').doc();
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  const staff=profile.data();
  if(!allowed(staff))throw new HttpsError('permission-denied','Active staff profile required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest||!idOk(p.heldBillId))throw new HttpsError('already-exists','Held bill request already used.');const existing=await tx.get(db.collection('posHeldBills').doc(p.heldBillId));return {heldBillId:p.heldBillId,saved:true,replayed:true,available:existing.exists&&existing.data()?.status==='held'};}
  // POS is enabled for all active staff, but telecaller sales operate online only.
  if(staff!.role==='telecaller'&&b.channel!=='online')throw new HttpsError('permission-denied','Telecaller drafts must use the online channel.');
  const ids=[...new Set(cart.map(l=>l.productId))],products=new Map<string,FirebaseFirestore.DocumentData>();
  for(const id of ids){const p=(await tx.get(db.collection('products').doc(id))).data();if(!p||p.status!=='active')throw new HttpsError('failed-precondition','A held-bill product is no longer active.');products.set(id,p);}
  for(const line of cart)if(line.saleUnit==='piece'&&(!Number.isInteger(products.get(line.productId)?.piecesPerPack)||Number(products.get(line.productId)?.piecesPerPack)<2))throw new HttpsError('failed-precondition','A product no longer supports piece billing.');
  if(values.customerId&&!(await tx.get(db.collection('customers').doc(values.customerId))).exists)throw new HttpsError('failed-precondition','Selected customer no longer exists. Review the draft.');
  const stamp=FieldValue.serverTimestamp(),createdByName=String(staff?.displayName??staff?.name??staff?.employeeName??'POS staff');
  // Intentionally retain captured draft prices, incomplete customer/shipping details. Checkout must revalidate all of them.
  tx.create(held,{...bill,status:'held',createdBy:uid,createdByName,createdAt:stamp,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,heldBillId:held.id,createdAt:stamp});
  return {heldBillId:held.id,saved:true,replayed:false,available:true};
 });
});
