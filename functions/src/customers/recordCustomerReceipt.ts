import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['accounts','manager','owner','super_admin']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const modes=new Set(['UPI','Cash','Card','Bank transfer','Cheque']);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const norm=(v:string)=>v.trim().replace(/\s+/g,'').toUpperCase();
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function cents(v:unknown,code:'invalid-argument'|'failed-precondition'){if(typeof v!=='number'||!Number.isFinite(v)||!Number.isSafeInteger(Math.round(v*100))||Math.abs(v*100-Math.round(v*100))>0.00001)throw new HttpsError(code,'Amount must be a valid value in whole paise.');return Math.round(v*100);}
// Financial receipt records an already-received payment only. No payment gateway or stock mutation.
// Explicit financial release approval required.
export const recordCustomerReceipt=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Finance leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='amount,customerId,paymentMode,referenceNo,requestId,saleId'||!idOk(d.customerId)||!idOk(d.saleId)||!modes.has(d.paymentMode)||typeof d.referenceNo!=='string'||d.referenceNo.trim().length>120||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Check customer, invoice, receipt amount, payment mode and reference.');
 const amount=cents(d.amount,'invalid-argument'),referenceNo=d.referenceNo.trim(),reference=norm(referenceNo);
 if(amount<=0||reference.length>120||(d.paymentMode!=='Cash'&&!reference))throw new HttpsError('invalid-argument','Enter a positive receipt amount and required transaction reference.');
 let referenceDocId='';try{if(reference)referenceDocId='ref_'+encodeURIComponent(reference);}catch{throw new HttpsError('invalid-argument','Invalid receipt reference.');}
 const id=hash(uid+':'+d.requestId.toLowerCase()),digest=hash(JSON.stringify({customerId:d.customerId,saleId:d.saleId,amount,paymentMode:d.paymentMode,referenceNo}));
 const receipts=db.collection('customerReceipts'),receiptRef=receipts.doc(referenceDocId||'customer-receipt-'+id),requestRef=db.collection('customerReceiptRequests').doc(id),saleRef=db.collection('sales').doc(d.saleId),customerRef=db.collection('customers').doc(d.customerId);
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(profileRef),tx.get(requestRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Finance leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Receipt request already used.');return {saved:true,receiptId:p.receiptId,receiptNo:p.receiptNo,invoiceNo:p.invoiceNo,replayed:true};}
  const receiptDate=new Date().toISOString().slice(0,10),receiptNo='CR-'+receiptDate.replace(/-/g,'')+'-'+id.slice(0,8).toUpperCase();
  const [customer,sale,existing,numberMatch,normalized,legacy]=await Promise.all([
   tx.get(customerRef),tx.get(saleRef),tx.get(receiptRef),tx.get(receipts.where('receiptNo','==',receiptNo).limit(1)),
   reference?tx.get(receipts.where('referenceNoNormalized','==',reference).limit(1)):Promise.resolve(null),
   reference?tx.get(receipts.where('referenceNo','==',referenceNo).limit(1)):Promise.resolve(null)
  ]);
  if(existing.exists||!numberMatch.empty||(normalized&&!normalized.empty)||(legacy&&!legacy.empty))throw new HttpsError('already-exists','Payment reference or receipt number already recorded. Review the earlier receipt.');
  const c=customer.data(),s=sale.data();
  if(!c||String(c.status??'active')!=='active'||typeof c.name!=='string'||!c.name.trim())throw new HttpsError('failed-precondition','Choose an active customer.');
  if(!s)throw new HttpsError('not-found','Invoice no longer exists.');
  if(s.customerId!==d.customerId||String(s.status??'').toLowerCase()!=='completed')throw new HttpsError('failed-precondition','Only completed invoices linked to this customer can receive a receipt.');
  const gross=cents(s.total,'failed-precondition'),credit=cents(s.creditNoteAmount??0,'failed-precondition'),net=Math.max(0,gross-credit);
  const paid=cents(s.paidAmount??(String(s.paymentMode??'').toLowerCase()==='credit'?0:s.total),'failed-precondition');
  const balance=cents(s.balanceDue??Math.max(0,net-paid)/100,'failed-precondition');
  if(gross<=0||credit<0||credit>gross||paid<0||balance!==Math.max(0,net-paid)||balance<=0||amount>balance||('netBalanceDue' in s&&cents(s.netBalanceDue,'failed-precondition')!==balance))throw new HttpsError('failed-precondition','Invoice balance changed or is inconsistent. Refresh and review.');
  const nextPaid=paid+amount,nextBalance=balance-amount,stamp=FieldValue.serverTimestamp(),invoiceNo=String(s.invoiceNo??d.saleId);
  tx.update(saleRef,{paidAmount:nextPaid/100,balanceDue:nextBalance/100,netBalanceDue:nextBalance/100,paymentStatus:nextBalance===0?'paid':'partial',lastReceiptId:receiptRef.id,updatedAt:stamp,updatedBy:uid});
  tx.create(receiptRef,{receiptNo,customerId:d.customerId,customerName:c.name,customerMobile:String(c.mobile??''),saleId:d.saleId,invoiceNo,amount:amount/100,paymentMode:d.paymentMode,referenceNo,referenceNoNormalized:reference,receiptDate,createdAt:stamp,createdBy:uid});
  tx.create(requestRef,{uid,digest,receiptId:receiptRef.id,receiptNo,invoiceNo,createdAt:stamp});
  return {saved:true,receiptId:receiptRef.id,receiptNo,invoiceNo,replayed:false};
 });
 });
