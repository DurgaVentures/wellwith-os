import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');
const idOk=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const whole=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
function version(v:any){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')==='revisionCount,updatedNanos,updatedSeconds'&&whole(v.revisionCount)&&whole(v.updatedSeconds)&&whole(v.updatedNanos)&&v.updatedNanos<1e9;}
const safe=(n:number)=>{if(!Number.isSafeInteger(n)||n<0)throw new HttpsError('invalid-argument','Invoice amount outside supported range.');return n;};
type Line={productId:string;quantity:number;unitCost:number;gstRate:number};
// One unpaid supplier invoice per PO. Requires explicit finance release approval.
// No inventory receipt, payment or externally sent invoice.
export const convertPurchaseOrderInvoice=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='acknowledgeVariance,dueDate,invoiceDate,items,orderId,requestId,supplierInvoiceNo,taxType,varianceReason,version'||!idOk(d.orderId)||!version(d.version)||typeof d.supplierInvoiceNo!=='string'||d.supplierInvoiceNo.trim().length>120||!normalize(d.supplierInvoiceNo)||!date(d.invoiceDate)||!date(d.dueDate)||d.dueDate<d.invoiceDate||!['same','inter'].includes(d.taxType)||typeof d.acknowledgeVariance!=='boolean'||typeof d.varianceReason!=='string'||d.varianceReason.trim().length>500||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.items)||d.items.length<1||d.items.length>100)throw new HttpsError('invalid-argument','Check invoice number, dates, PO version and line items.');
 const items:Line[]=d.items.map((l:any)=>{
  if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='gstRate,productId,quantity,unitCost'||!idOk(l.productId)||!whole(l.quantity)||l.quantity<=0||typeof l.unitCost!=='number'||!Number.isFinite(l.unitCost)||l.unitCost<0||!Number.isSafeInteger(Math.round(l.unitCost*100))||Math.abs(l.unitCost*100-Math.round(l.unitCost*100))>0.00001||typeof l.gstRate!=='number'||!Number.isFinite(l.gstRate)||l.gstRate<0||l.gstRate>100)throw new HttpsError('invalid-argument','Check item quantities, prices in whole paise and GST rate.');
  return {productId:l.productId,quantity:l.quantity,unitCost:l.unitCost,gstRate:l.gstRate};
 });
 const invoiceNo=d.supplierInvoiceNo.trim(),normalized=normalize(invoiceNo),reason=d.varianceReason.trim();
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({orderId:d.orderId,version:d.version,invoiceNo,invoiceDate:d.invoiceDate,dueDate:d.dueDate,taxType:d.taxType,items,acknowledgeVariance:d.acknowledgeVariance,reason}));
 const orders=db.collection('purchaseOrders'),order=orders.doc(d.orderId),invoices=db.collection('purchaseInvoices'),requestRef=db.collection('purchaseOrderInvoiceRequests').doc(id),purchaseNo='PUR-'+d.invoiceDate.replace(/-/g,'')+'-'+id.slice(0,5).toUpperCase();
 return db.runTransaction(async tx=>{
  const [profile,prior,poSnap,numberMatch]=await Promise.all([tx.get(profileRef),tx.get(requestRef),tx.get(order),tx.get(invoices.where('purchaseNo','==',purchaseNo).limit(1))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Invoice conversion request already used.');return {saved:true,invoiceId:p.invoiceId,purchaseNo:p.purchaseNo,poNo:p.poNo,hasVariance:p.hasVariance,replayed:true};}
  const po=poSnap.data();
  if(!po||!['issued','partially_received','received'].includes(po.status)||po.linkedPurchaseInvoiceId||!numberMatch.empty||!(po.updatedAt instanceof Timestamp)||po.updatedAt.seconds!==d.version.updatedSeconds||po.updatedAt.nanoseconds!==d.version.updatedNanos||(po.revisionCount??0)!==d.version.revisionCount||!idOk(po.supplierId)||typeof po.supplierName!=='string'||!po.supplierName.trim()||!Array.isArray(po.items)||po.items.length!==items.length)throw new HttpsError('failed-precondition','PO changed or already has an invoice. Refresh and review.');
  // Use the Supplier Ledger's canonical supplier/reference document ID so concurrent
  // conversion and freeform invoice creation cannot reserve different invoice records.
  const ref=invoices.doc('supplier-invoice-'+hash(po.supplierId+':'+normalized));
  const [supplier,linked,duplicates,existing]=await Promise.all([tx.get(db.collection('suppliers').doc(po.supplierId)),tx.get(invoices.where('purchaseOrderId','==',d.orderId).limit(1)),tx.get(invoices.where('supplierId','==',po.supplierId).limit(1001)),tx.get(ref)]);
  if(duplicates.size>1000)throw new HttpsError('failed-precondition','Supplier history exceeds the bounded duplicate review. Contact Accounts before recording another invoice.');
  if(existing.exists||!supplier.exists||!linked.empty||duplicates.docs.some(x=>normalize(String(x.data().supplierInvoiceNo??''))===normalized))throw new HttpsError('already-exists','Supplier invoice or equivalent supplier reference already recorded.');
  let taxable=0,tax=0;
  const lines=items.map((l,i)=>{
   const p=po.items[i];if(!p||p.productId!==l.productId||p.quantity!==l.quantity||typeof p.productName!=='string'||!p.productName.trim()||typeof p.unitCost!=='number'||!Number.isFinite(p.unitCost)||p.unitCost<0||typeof p.gstRate!=='number'||!Number.isFinite(p.gstRate)||p.gstRate<0)throw new HttpsError('failed-precondition','Invoice item identity/quantity does not match current PO.');
   const base=safe(Math.round(l.unitCost*100)*l.quantity),gst=safe(Math.round(base*l.gstRate/100));taxable=safe(taxable+base);tax=safe(tax+gst);
   return {...l,productName:p.productName,sku:String(p.sku??''),hsn:String(p.hsn??''),unit:String(p.unit??'pcs'),taxableValue:base/100,taxAmount:gst/100,lineTotal:safe(base+gst)/100,purchaseOrderId:d.orderId,purchaseOrderLineIndex:i,poUnitCost:p.unitCost,poGstRate:p.gstRate};
  });
  const variance=lines.filter(l=>l.unitCost!==l.poUnitCost||l.gstRate!==l.poGstRate).map(l=>({lineIndex:l.purchaseOrderLineIndex,productId:l.productId,poUnitCost:l.poUnitCost,invoiceUnitCost:l.unitCost,poGstRate:l.poGstRate,invoiceGstRate:l.gstRate}));
  const hasVariance=variance.length>0;if(hasVariance&&(!d.acknowledgeVariance||reason.length<5))throw new HttpsError('failed-precondition','Acknowledge current PO price/GST variance and enter a reason.');
  const total=safe(taxable+tax);if(total<=0)throw new HttpsError('invalid-argument','Invoice total must be greater than zero.');
  const cgst=d.taxType==='same'?Math.round(tax/2):0,sgst=d.taxType==='same'?tax-cgst:0,igst=d.taxType==='inter'?tax:0,stamp=FieldValue.serverTimestamp(),poNo=String(po.poNo??d.orderId);
  tx.create(ref,{purchaseNo,supplierInvoiceNo:invoiceNo,supplierId:po.supplierId,supplierName:po.supplierName,supplierGstin:String(po.supplierGstin??''),invoiceDate:d.invoiceDate,dueDate:d.dueDate,status:'active',paymentStatus:'unpaid',totalAmount:total/100,taxableTotal:taxable/100,taxType:d.taxType,cgstTotal:cgst/100,sgstTotal:sgst/100,igstTotal:igst/100,items:lines,paidAmount:0,balanceDue:total/100,purchaseReturnAmount:0,netBalanceDue:total/100,notes:('Created from Purchase Order '+poNo+'.'+(hasVariance?' Accepted PO price/GST variance: '+reason+'.':'')+' '+String(po.notes??'')).trim(),poVariance:{status:hasVariance?'accepted':'none',reason:hasVariance?reason:'',lines:variance},purchaseOrderId:d.orderId,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.update(order,{linkedPurchaseInvoiceId:ref.id,purchaseNo,invoiceLinkedAt:stamp,updatedAt:stamp});
  tx.create(requestRef,{uid,digest,invoiceId:ref.id,purchaseNo,poNo,hasVariance,createdAt:stamp});
  return {saved:true,invoiceId:ref.id,purchaseNo,poNo,hasVariance,replayed:false};
 });
 });
