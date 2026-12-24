import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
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
// Review-only draft storage, not invoice/payment/stock authority. Existing resume/discard not changed.
export const saveHeldPosBill=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active staff profile required.');
 const d=request.data,b=d?.bill;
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
