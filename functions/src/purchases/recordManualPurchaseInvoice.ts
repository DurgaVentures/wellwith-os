import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError,onCall,type CallableRequest} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function date(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v;
}
function amount(v:number){if(!Number.isSafeInteger(v)||v<0)throw new HttpsError('invalid-argument','Invoice amount is outside the supported range.');return v;}
type Line={productId:string;quantity:number;unitCost:number;gstRate:number;rateIncludesGst?:boolean};
// Existing procurement manual supplier payable creation; no physical stock receipt or payment initiation.
export async function prepareManualPurchaseInvoice(request:CallableRequest<any>, combined?:{tx:Transaction;defer:(invoice:DocumentData,write:()=>void)=>void}){
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='dueDate,invoiceDate,items,notes,requestId,supplierId,supplierInvoiceNo,taxType'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!validId(d.supplierId)||typeof d.supplierInvoiceNo!=='string'||d.supplierInvoiceNo.trim().length<1||d.supplierInvoiceNo.trim().length>120||!normalize(d.supplierInvoiceNo)||!date(d.invoiceDate)||!date(d.dueDate)||d.dueDate<d.invoiceDate||!['same','inter'].includes(d.taxType)||typeof d.notes!=='string'||d.notes.trim().length>2000||!Array.isArray(d.items)||d.items.length<1||d.items.length>100)throw new HttpsError('invalid-argument','Check supplier invoice number, dates, tax type and lines.');
 const lines:Line[]=d.items.map((l:any)=>{
  if(!l||typeof l!=='object'||Array.isArray(l)||!['gstRate,productId,quantity,unitCost','gstRate,productId,quantity,rateIncludesGst,unitCost'].includes(Object.keys(l).sort().join(','))||(Object.hasOwn(l,'rateIncludesGst')&&typeof l.rateIncludesGst!=='boolean')||!validId(l.productId)||typeof l.quantity!=='number'||!Number.isSafeInteger(l.quantity)||l.quantity<=0||typeof l.unitCost!=='number'||!Number.isFinite(l.unitCost)||l.unitCost<0||typeof l.gstRate!=='number'||!Number.isFinite(l.gstRate)||l.gstRate<0||l.gstRate>100)throw new HttpsError('invalid-argument','Choose a product, whole positive quantity, non-negative cost and GST rate from 0–100.');
  return {productId:l.productId,quantity:l.quantity,unitCost:l.unitCost,gstRate:l.gstRate,...(l.rateIncludesGst===true?{rateIncludesGst:true}:{})};
 });
 const invoiceNo=d.supplierInvoiceNo.trim(),normalized=normalize(invoiceNo),notes=d.notes.trim();
 const id='supplier-invoice-'+hash(d.supplierId+':'+normalized),requestId=hash(uid+':'+d.requestId.toLowerCase());
 const digest=hash(JSON.stringify({supplierId:d.supplierId,invoiceNo,invoiceDate:d.invoiceDate,dueDate:d.dueDate,taxType:d.taxType,notes,lines}));
 const invoices=db.collection('purchaseInvoices'),ref=invoices.doc(id),supplierRef=db.collection('suppliers').doc(d.supplierId),receipt=db.collection('manualPurchaseInvoiceRequests').doc(requestId);
 const run=async(tx:Transaction)=>{
  const [profile,prior,existing]=await Promise.all([tx.get(profileRef),tx.get(receipt),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest||p.invoiceId!==id)throw new HttpsError('already-exists','Manual supplier invoice request already used.');return {saved:true,id,purchaseNo:p.purchaseNo,replayed:true};}
  if(existing.exists)throw new HttpsError('already-exists','This supplier invoice number is already recorded. Review the earlier invoice.');
  const [supplierSnap,duplicates]=await Promise.all([tx.get(supplierRef),tx.get(invoices.where('supplierId','==',d.supplierId).limit(1001))]);
  if(duplicates.size>1000)throw new HttpsError('failed-precondition','Supplier history exceeds the bounded duplicate review. Contact Accounts before recording another invoice.');
  const supplier=supplierSnap.data(),supplierName=String(supplier?.name??supplier?.supplierName??'').trim();
  if(!supplier||String(supplier.status??'active')!=='active'||!supplierName)throw new HttpsError('failed-precondition','Select an active supplier.');
  if(duplicates.docs.some(x=>normalize(String(x.data().supplierInvoiceNo??''))===normalized))throw new HttpsError('already-exists','This supplier invoice number is already recorded, including equivalent formatting.');
  const unique=[...new Set(lines.map(l=>l.productId))];
  const productSnaps=await Promise.all(unique.map(productId=>tx.get(db.collection('products').doc(productId))));
  const products=new Map(productSnaps.map(s=>[s.id,s.data()]));
  let taxablePaise=0,taxPaise=0;
  const items=lines.map(l=>{
   const p=products.get(l.productId);
   if(!p||String(p.status??'active')!=='active'||typeof p.name!=='string'||!p.name.trim())throw new HttpsError('failed-precondition','One product is no longer active.');
   const enteredTotal=amount(Math.round(l.quantity*l.unitCost*100));
   const taxable=l.rateIncludesGst?amount(Math.round(enteredTotal*100/(100+l.gstRate))):enteredTotal;
   const tax=l.rateIncludesGst?amount(enteredTotal-taxable):amount(Math.round(taxable*l.gstRate/100));
   // Inclusive prices are gross amounts; the immutable stock-cost lot remains the net taxable cost.
   const netUnitCost=l.rateIncludesGst?taxable/(100*l.quantity):l.unitCost;
   taxablePaise=amount(taxablePaise+taxable);taxPaise=amount(taxPaise+tax);
   return {...l,unitCost:netUnitCost,...(l.rateIncludesGst?{enteredUnitRate:l.unitCost}:{}),productName:p.name,sku:String(p.sku??''),hsn:'',unit:String(p.unit??'pcs'),taxableValue:taxable/100,taxAmount:tax/100,lineTotal:amount(taxable+tax)/100};
  });
  const total=amount(taxablePaise+taxPaise);
  if(total<=0)throw new HttpsError('invalid-argument','Invoice total must be greater than zero.');
  const cgst=d.taxType==='same'?Math.round(taxPaise/2):0,sgst=d.taxType==='same'?taxPaise-cgst:0,igst=d.taxType==='inter'?taxPaise:0;
  const purchaseNo='PUR-'+d.invoiceDate.replace(/-/g,'')+'-'+id.slice(-6).toUpperCase(),totalAmount=total/100,stamp=FieldValue.serverTimestamp();
  // Preserve existing visible purchase-number format, but refuse a collision.
  const numberMatch=await tx.get(invoices.where('purchaseNo','==',purchaseNo).limit(1));
  if(!numberMatch.empty)throw new HttpsError('already-exists','Purchase number conflict. No invoice recorded.');
  const invoice={purchaseNo,supplierInvoiceNo:invoiceNo,supplierId:d.supplierId,supplierName,supplierGstin:String(supplier.gstin??''),invoiceDate:d.invoiceDate,dueDate:d.dueDate,status:'active',paymentStatus:'unpaid',totalAmount,taxableTotal:taxablePaise/100,taxType:d.taxType,cgstTotal:cgst/100,sgstTotal:sgst/100,igstTotal:igst/100,items,paidAmount:0,balanceDue:totalAmount,purchaseReturnAmount:0,netBalanceDue:totalAmount,notes,purchaseOrderId:'',invoiceSource:'manual',attachments:[],createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid};
  const write=()=>{tx.create(ref,invoice);tx.create(receipt,{uid,digest,invoiceId:id,purchaseNo,total:totalAmount,createdAt:stamp});};
  if(combined)combined.defer(invoice,write);else write();
  return {saved:true,id,purchaseNo,replayed:false};
 };
 return combined?run(combined.tx):db.runTransaction(run);
}
export const recordManualPurchaseInvoice=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},request=>prepareManualPurchaseInvoice(request));
