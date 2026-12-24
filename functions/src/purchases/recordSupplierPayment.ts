import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['accounts','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const modes=new Set(['Bank transfer','UPI','Cash','Cheque','Card']);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const normalized=(v:string)=>v.trim().toUpperCase().replace(/\s+/g,'');
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function date(v:unknown):v is string{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;const d=new Date(v+'T00:00:00Z');return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===v;}
function cents(v:unknown,code:'invalid-argument'|'failed-precondition'){
 if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError(code,'Amount must be a valid value in whole paise.');
 return Math.round(v*100);
}
type Allocation={invoiceId:string;amount:number};
// Records an already-sent payment, not a payment initiation. Financial release approval required.
export const recordSupplierPayment=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='allocations,paymentDate,paymentMode,referenceNo,requestId,supplierId'||!idOk(d.supplierId)||!date(d.paymentDate)||!modes.has(d.paymentMode)||typeof d.referenceNo!=='string'||d.referenceNo.trim().length>100||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.allocations)||d.allocations.length<1||d.allocations.length>100)throw new HttpsError('invalid-argument','Check payment date, mode, reference and invoice allocations.');
 const referenceNo=d.referenceNo.trim(),reference=normalized(referenceNo);
 if(d.paymentMode!=='Cash'&&!reference)throw new HttpsError('invalid-argument','Transaction reference required.');
 if(reference.length>100)throw new HttpsError('invalid-argument','Transaction reference is too long.');
 const allocations:Allocation[]=d.allocations.map((a:any)=>{
  if(!a||typeof a!=='object'||Array.isArray(a)||Object.keys(a).sort().join(',')!=='amount,invoiceId'||!idOk(a.invoiceId))throw new HttpsError('invalid-argument','Invalid allocation.');
  const n=cents(a.amount,'invalid-argument');if(n<=0)throw new HttpsError('invalid-argument','Allocation must be positive.');return {invoiceId:a.invoiceId,amount:n/100};
 });
 if(new Set(allocations.map(a=>a.invoiceId)).size!==allocations.length)throw new HttpsError('invalid-argument','Duplicate invoice allocation.');
 const total=allocations.reduce((sum,a)=>sum+cents(a.amount,'invalid-argument'),0);
 if(!Number.isSafeInteger(total)||total<=0)throw new HttpsError('invalid-argument','Invalid voucher total.');
 const id=hash(uid+':'+d.requestId.toLowerCase()),paymentNo='SP-'+d.paymentDate.replace(/-/g,'')+'-'+id.slice(0,5).toUpperCase();
 const referenceKey=reference?d.paymentMode.toUpperCase()+':'+reference:'';
 const referenceDocId=referenceKey?'supplier-payment-ref-'+Buffer.from(referenceKey).toString('hex'):'';
 const payload={supplierId:d.supplierId,paymentDate:d.paymentDate,paymentMode:d.paymentMode,referenceNo,allocations};
 const digest=hash(JSON.stringify(payload)),receiptRef=db.collection('supplierPaymentRequests').doc(id);
 const payments=db.collection('supplierPayments'), invoices=db.collection('purchaseInvoices');
 const paymentRefs=allocations.map((a,i)=>payments.doc(i===0&&referenceDocId?referenceDocId:'supplier-payment-'+id+'-'+i));
 const invoiceRefs=allocations.map(a=>invoices.doc(a.invoiceId));
 return db.runTransaction(async tx=>{
  const [profile,receipt]=await Promise.all([tx.get(profileRef),tx.get(receiptRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Accounts, Owner or Super Admin access required.');
  if(receipt.exists){const p=receipt.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Payment request already used.');return {saved:true,paymentNo:p.paymentNo,total:p.total,allocationCount:p.allocationCount,replayed:true};}
  const [supplier,numberMatch,docs,existingRefs,legacy]=await Promise.all([
   tx.get(db.collection('suppliers').doc(d.supplierId)),tx.get(payments.where('paymentNo','==',paymentNo).limit(1)),
   Promise.all(invoiceRefs.map(r=>tx.get(r))),Promise.all(paymentRefs.map(r=>tx.get(r))),
   reference?tx.get(payments.where('paymentMode','==',d.paymentMode).limit(1001)):Promise.resolve(null)
  ]);
  const s=supplier.data();if(!s||String(s.status??'active')!=='active'||typeof s.name!=='string'||!s.name.trim())throw new HttpsError('failed-precondition','Select an active supplier.');
  if(!numberMatch.empty||existingRefs.some(x=>x.exists))throw new HttpsError('already-exists','Payment reference or voucher number already recorded.');
  if(legacy&&legacy.size>1000)throw new HttpsError('failed-precondition','Payment reference history exceeds the bounded duplicate review. Contact Accounts before recording another payment.');
  if(reference&&legacy?.docs.some(x=>{const p=x.data();return p.referenceKey===referenceKey||normalized(String(p.referenceNo??''))===reference;}))throw new HttpsError('already-exists','Transaction reference already recorded.');
  const updates=docs.map((snap,i)=>{
   const v=snap.data();if(!v)throw new HttpsError('not-found','Purchase invoice not found.');
   if(v.supplierId!==d.supplierId||v.status!=='active'||!date(v.invoiceDate)||d.paymentDate<v.invoiceDate)throw new HttpsError('failed-precondition','Invoice supplier, status or payment date changed.');
   const invoiceTotal=cents(v.totalAmount,'failed-precondition'),priorPaid=cents(v.paidAmount??0,'failed-precondition');
   const balance=cents(v.balanceDue??(invoiceTotal-priorPaid)/100,'failed-precondition'),returned=cents(v.purchaseReturnAmount??0,'failed-precondition');
   const net=cents(v.netBalanceDue??(balance-returned)/100,'failed-precondition'),amount=cents(allocations[i].amount,'invalid-argument');
   if(invoiceTotal<=0||priorPaid<0||balance!==invoiceTotal-priorPaid||returned<0||net!==balance-returned||net<=0||amount>net)throw new HttpsError('failed-precondition','Invoice accounting balance changed or is inconsistent. Refresh and review before recording payment.');
   return {v,paid:priorPaid+amount,due:balance-amount,net:net-amount};
  });
  const stamp=FieldValue.serverTimestamp();
  updates.forEach(({v,paid,due,net},i)=>{
   tx.update(invoiceRefs[i],{paidAmount:paid/100,balanceDue:due/100,netBalanceDue:net/100,paymentStatus:due===0?'paid':'partial',lastPaymentId:paymentRefs[i].id,updatedAt:stamp,updatedBy:uid});
   tx.create(paymentRefs[i],{paymentNo,batchId:id,supplierId:d.supplierId,supplierName:s.name,purchaseInvoiceId:allocations[i].invoiceId,purchaseNo:String(v.purchaseNo??allocations[i].invoiceId),supplierInvoiceNo:String(v.supplierInvoiceNo??''),amount:allocations[i].amount,voucherTotal:total/100,paymentMode:d.paymentMode,referenceNo,referenceKey,paymentDate:d.paymentDate,createdAt:stamp,createdBy:uid});
  });
  tx.create(receiptRef,{uid,digest,paymentNo,total:total/100,allocationCount:allocations.length,createdAt:stamp});
  return {saved:true,paymentNo,total:total/100,allocationCount:allocations.length,replayed:false};
 });
 });
