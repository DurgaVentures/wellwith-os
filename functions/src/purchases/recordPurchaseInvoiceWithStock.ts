import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {prepareManualPurchaseInvoice} from './recordManualPurchaseInvoice.js';
import {postPurchaseGoodsReceipt,MAX_PURCHASE_RECEIPT_LINES} from './recordPurchaseGoodsReceipt.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const object=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
function canonical(v:any):any{return Array.isArray(v)?v.map(canonical):object(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;}
// All invoice and receipt reads are performed before writing. No separate supplier payment is implied.
export const recordPurchaseInvoiceWithStock=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid),d=request.data;
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Inventory leadership required.');
 if(!object(d)||Object.keys(d).sort().join(',')!=='invoice,receipt'||!object(d.invoice)||!object(d.receipt)||!['lines,receivedDate,warehouseId','exhibitionId,lines,receivedDate,warehouseId'].includes(Object.keys(d.receipt).sort().join(','))||(Object.hasOwn(d.receipt,'exhibitionId')&&(d.receipt.warehouseId!=='exhibition'||typeof d.receipt.exhibitionId!=='string'||!d.receipt.exhibitionId||d.receipt.exhibitionId.length>150||d.receipt.exhibitionId.includes('/')||['.','..'].includes(d.receipt.exhibitionId)||/^__.*__$/.test(d.receipt.exhibitionId)))||typeof d.invoice.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.invoice.requestId)||!Array.isArray(d.invoice.items)||!Array.isArray(d.receipt.lines)||d.invoice.items.length<1||d.invoice.items.length>MAX_PURCHASE_RECEIPT_LINES||d.receipt.lines.length!==d.invoice.items.length)throw new HttpsError('invalid-argument','Enter a complete purchase bill and batch details for every line (maximum 60).');
 const indices=new Set<number>();
 const validDate=(v:any)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&!isNaN(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
 const localDate=new Date(Date.now()+19800000).toISOString().slice(0,10);
 if(!['store','online','exhibition'].includes(d.receipt.warehouseId)||!validDate(d.receipt.receivedDate)||d.receipt.receivedDate>localDate)throw new HttpsError('invalid-argument','Check warehouse and received date.');
 for(const l of d.receipt.lines){const item=d.invoice.items[l?.lineIndex];if(!object(l)||!Number.isSafeInteger(l.lineIndex)||l.lineIndex<0||indices.has(l.lineIndex)||!object(item)||l.expectedProductId!==item.productId||!Number.isSafeInteger(l.quantity)||l.quantity<0||l.quantity>item.quantity||!['batchNo,expectedProductId,expiryDate,lineIndex,mfgDate,note,quantity','batchNo,damagedQty,expectedProductId,expiryDate,lineIndex,mfgDate,note,quantity'].includes(Object.keys(l).sort().join(','))||(Object.hasOwn(l,'damagedQty')&&(!Number.isSafeInteger(l.damagedQty)||l.damagedQty<0||l.damagedQty>l.quantity))||(l.quantity===0&&(l.batchNo!==''||l.mfgDate!==''||l.expiryDate!==''||l.note!=='')))throw new HttpsError('invalid-argument','Received quantity must be between zero and billed quantity, and damaged quantity cannot exceed received.');indices.add(l.lineIndex);}
 const serialized=JSON.stringify(canonical(d));if(serialized.length>100000)throw new HttpsError('invalid-argument','Purchase details are too large.');
 const digest=hash(serialized),ref=db.collection('purchaseInvoiceWithStockRequests').doc(hash(uid+':'+d.invoice.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Combined purchase request already used.');return {...p.result,replayed:true};}
  const deferred:{invoice?:DocumentData;write?:()=>void}={};
  const bill=await prepareManualPurchaseInvoice({...request,data:d.invoice},{tx,defer:(invoice,write)=>{deferred.invoice=invoice;deferred.write=write;}});
  if(bill.replayed||!deferred.invoice||!deferred.write)throw new HttpsError('already-exists','This purchase invoice is already recorded. Review the previous entry; do not post it again.');
  const received=d.receipt.lines.filter((l:any)=>l.quantity>0);
  // A zero-received item is an unpaid/paid-as-billed financial line with no physical
  // movement. Missing stock remains pending against the invoice and is received later.
  if(!received.length&&d.receipt.exhibitionId){
   const event=(await tx.get(db.doc('exhibitionEvents/'+d.receipt.exhibitionId))).data();
   if(!event||event.stockScopeVersion!==1||!['active','draft','planned','upcoming'].includes(event.status)||event.closedAt!==undefined)throw new HttpsError('failed-precondition','Selected exhibition is not available for stock.');
  }
  const goods=received.length?await postPurchaseGoodsReceipt({...request,data:{...d.receipt,lines:received,invoiceId:bill.id,requestId:d.invoice.requestId}},{tx,invoiceId:bill.id,invoice:deferred.invoice}):null;
  if(goods?.replayed)throw new HttpsError('already-exists','This receipt request is already recorded.');
  deferred.write();
  const lines=d.receipt.lines.map((l:any)=>goods?.lines.find((r:any)=>r.lineIndex===l.lineIndex)??{lineIndex:l.lineIndex,qty:0,saleableQty:0,damagedQty:0,productName:String(deferred.invoice!.items[l.lineIndex].productName),receiptId:'',movementId:'',batchId:''});
  const result={saved:true,id:bill.id,purchaseNo:bill.purchaseNo,receiptNo:goods?.receiptNo??'',lines,replayed:false,...(goods?.exhibitionId?{exhibitionId:goods.exhibitionId}:{})};
  tx.create(ref,{uid,digest,result,createdAt:FieldValue.serverTimestamp()});
  return result;
 });
});
