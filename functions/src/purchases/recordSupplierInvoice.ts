import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['accounts','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const normalize=(v:string)=>v.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g,'');
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const date=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(new Date(v+'T00:00:00Z').valueOf())&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const str=(v:unknown,n:number)=>typeof v==='string'&&v.trim().length<=n;
function paise(v:unknown){if(typeof v!=='number'||!Number.isFinite(v)||v<0||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError('invalid-argument','Enter a valid nonnegative unit cost in whole paise.');return Math.round(v*100);}
function safe(v:number){if(!Number.isSafeInteger(v)||v<0)throw new HttpsError('invalid-argument','Invoice amount outside the supported range.');return v;}
type Item={productId:string;productName:string;hsn:string;quantity:number;unitCost:number;gstRate:number};
// Supplier Ledger freeform expenditure invoice (can use manual description).
// Creates unpaid payable only, never receives stock or initiates payment.
// Financial release approval required.
export const recordSupplierInvoice=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='dueDate,invoiceDate,items,notes,requestId,supplierId,supplierInvoiceNo,taxType'||!idOk(d.supplierId)||!str(d.supplierInvoiceNo,120)||!normalize(d.supplierInvoiceNo)||!date(d.invoiceDate)||!date(d.dueDate)||d.dueDate<d.invoiceDate||!['same','inter'].includes(d.taxType)||!str(d.notes,2000)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.items)||d.items.length<1||d.items.length>100)throw new HttpsError('invalid-argument','Check supplier invoice number, dates, tax type and lines.');
 const items:Item[]=d.items.map((l:any)=>{
  if(!l||typeof l!=='object'||Array.isArray(l)||Object.keys(l).sort().join(',')!=='gstRate,hsn,productId,productName,quantity,unitCost'||!(l.productId===''||idOk(l.productId))||!str(l.productName,300)||!l.productName.trim()||!str(l.hsn,30)||!Number.isSafeInteger(l.quantity)||l.quantity<=0||typeof l.gstRate!=='number'||!Number.isFinite(l.gstRate)||l.gstRate<0||l.gstRate>100)throw new HttpsError('invalid-argument','Complete each item description, valid HSN, whole quantity, cost and GST rate.');
  return {productId:l.productId,productName:l.productName.trim(),hsn:l.hsn.trim(),quantity:l.quantity,unitCost:paise(l.unitCost)/100,gstRate:l.gstRate};
 });
 const invoiceNo=d.supplierInvoiceNo.trim(),normalized=normalize(invoiceNo),notes=d.notes.trim();
 const requestId=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({supplierId:d.supplierId,invoiceNo,invoiceDate:d.invoiceDate,dueDate:d.dueDate,taxType:d.taxType,notes,items}));
 const id='supplier-invoice-'+hash(d.supplierId+':'+normalized);
 const invoices=db.collection('purchaseInvoices'),ref=invoices.doc(id),receipt=db.collection('supplierInvoiceRequests').doc(requestId);
 const productIds=[...new Set(items.map(l=>l.productId).filter(Boolean))];
 return db.runTransaction(async tx=>{
  const [profile,prior,existing]=await Promise.all([tx.get(profileRef),tx.get(receipt),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Invoice request already used.');return {saved:true,id:p.invoiceId,purchaseNo:p.purchaseNo,total:p.total,replayed:true};}
  if(existing.exists)throw new HttpsError('already-exists','This supplier invoice number is already recorded.');
  const today=new Date().toISOString().slice(0,10),purchaseNo='PUR-'+today.replace(/-/g,'')+'-'+requestId.slice(0,5).toUpperCase();
  const [supplier,duplicates,numberMatch,products]=await Promise.all([tx.get(db.collection('suppliers').doc(d.supplierId)),tx.get(invoices.where('supplierId','==',d.supplierId).limit(1001)),tx.get(invoices.where('purchaseNo','==',purchaseNo).limit(1)),Promise.all(productIds.map(x=>tx.get(db.collection('products').doc(x))))]);
  const s=supplier.data();if(!s||String(s.status??'active')!=='active'||typeof s.name!=='string'||!s.name.trim())throw new HttpsError('failed-precondition','Select an active supplier.');
  if(duplicates.size>1000)throw new HttpsError('failed-precondition','Supplier history exceeds the bounded duplicate review. Contact Accounts before recording another invoice.');
  if(duplicates.docs.some(x=>normalize(String(x.data().supplierInvoiceNo??''))===normalized)||!numberMatch.empty)throw new HttpsError('already-exists','Equivalent supplier invoice number or purchase number already recorded.');
  const byId=new Map(products.map(p=>[p.id,p.data()]));
  let taxable=0,tax=0;
  const lines=items.map(l=>{
   const p=l.productId?byId.get(l.productId):null;
   if(l.productId&&(!p||!p.name))throw new HttpsError('failed-precondition','A selected product no longer exists. Choose a product or enter a manual description.');
   const base=safe(paise(l.unitCost)*l.quantity),gst=safe(Math.round(base*l.gstRate/100));
   taxable=safe(taxable+base);tax=safe(tax+gst);
   return {...l,sku:String(p?.sku??''),unit:String(p?.unit??'pcs'),taxableValue:base/100,taxAmount:gst/100,lineTotal:safe(base+gst)/100};
  });
  const total=safe(taxable+tax);if(total<=0)throw new HttpsError('invalid-argument','Invoice total must be greater than zero.');
  const cgst=d.taxType==='same'?Math.round(tax/2):0,sgst=d.taxType==='same'?tax-cgst:0,igst=d.taxType==='inter'?tax:0,stamp=FieldValue.serverTimestamp();
  tx.create(ref,{purchaseNo,supplierInvoiceNo:invoiceNo,supplierId:d.supplierId,supplierName:s.name,supplierGstin:String(s.gstin??''),invoiceDate:d.invoiceDate,dueDate:d.dueDate,status:'active',paymentStatus:'unpaid',totalAmount:total/100,taxableTotal:taxable/100,taxType:d.taxType,cgstTotal:cgst/100,sgstTotal:sgst/100,igstTotal:igst/100,items:lines,paidAmount:0,balanceDue:total/100,purchaseReturnAmount:0,netBalanceDue:total/100,notes,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,invoiceId:id,purchaseNo,total:total/100,createdAt:stamp});
  return {saved:true,id,purchaseNo,total:total/100,replayed:false};
 });
 });
