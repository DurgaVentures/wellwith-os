import {FieldValue,Timestamp,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {onDocumentCreated} from 'firebase-functions/v2/firestore';

const RUNTIME='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
export const TELECALLER_POS_CRM_VERSION='telecaller_server_v1';
const CHANNELS=new Set(['store','exhibition','online']);
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function mobile(v:unknown){let m=String(v??'').replace(/\D/g,'');if(m.length===12&&m.startsWith('91'))m=m.slice(2);if(m.length===11&&m.startsWith('0'))m=m.slice(1);return /^[6-9]\d{9}$/.test(m)?m:'';}
const text=(v:unknown,max=200)=>typeof v==='string'?v.trim().slice(0,max):'';
const minus=(n:number)=>Math.round(n*100)/100;
const active=(p:DocumentData|undefined)=>p?.status==='active'&&p.role==='telecaller';
const when=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;

// A server-only authorization receipt is bound to the exact pending POS sale
// ID, active telecaller, channel, and primary customer identity. It returns no
// CRM or other staff information and creates neither a lead nor a transaction.
export async function prepareTelecallerPosCrm(db:Firestore,uid:string,d:any){
 if(!d||Object.keys(d).sort().join(',')!=='action,channel,customerId,mobile,saleId'||!id(d.saleId)||!id(d.customerId)||typeof d.channel!=='string'||!CHANNELS.has(d.channel)||typeof d.mobile!=='string'||mobile(d.mobile)!==d.mobile)throw new HttpsError('invalid-argument','Review the selected customer before billing.');
 const saleId=d.saleId,customerId=d.customerId,number=d.mobile,channel=d.channel;
 const receipt=db.doc('telecallerPosCrmRequests/'+saleId),customer=db.doc('customers/'+customerId);
 return db.runTransaction(async tx=>{
  const [staff,c,prior]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(customer),tx.get(receipt)]);
  if(!active(staff.data()))throw new HttpsError('permission-denied','Only an active telecaller can prepare this POS follow-up.');
  const existing=c.data();
  if(existing){if(String(existing.status??'active')!=='active'||mobile(existing.mobile)!==number||(existing.mobileNormalized&&mobile(existing.mobileNormalized)!==number))throw new HttpsError('failed-precondition','Customer identity needs review.');}
  else if(customerId!=='mobile_'+number)throw new HttpsError('failed-precondition','Customer identity needs review.');
  const matches=await tx.get(db.collection('customers').select('mobile','mobileNormalized').limit(5001));
  if(matches.size>5000||matches.docs.some(x=>x.id!==customerId&&[x.data().mobile,x.data().mobileNormalized].some(v=>mobile(v)===number)))throw new HttpsError('failed-precondition','Customer identity needs review. Save or select the exact customer before billing.');
  const payload={version:TELECALLER_POS_CRM_VERSION,saleId,customerId,mobile:number,channel,actor:uid};
  if(prior.exists){const p=prior.data()!;if(Object.entries(payload).some(([k,v])=>p[k]!==v))throw new HttpsError('already-exists','This billing attempt is tied to different customer details.');return {prepared:true};}
  tx.create(receipt,{...payload,createdAt:FieldValue.serverTimestamp()});
  return {prepared:true};
 });
}

// Legacy receipt compatibility only. A validated POS event is recorded as
// skipped, never materialized into a CRM lead. Old retries cannot recreate
// archived leads; customer and sale writes remain in the checkout transaction.
export async function materializeTelecallerPosCrm(db:Firestore,saleId:string){
 if(!id(saleId))return 'invalid';
 const saleRef=db.doc('sales/'+saleId),requestRef=db.doc('telecallerPosCrmRequests/'+saleId);
 return db.runTransaction(async tx=>{
  const [saleSnap,requestSnap]=await Promise.all([tx.get(saleRef),tx.get(requestRef)]);
  const sale=saleSnap.data(),request=requestSnap.data();
  if(!sale||sale.crmFollowUpMaterialization!==TELECALLER_POS_CRM_VERSION||!request||request.version!==TELECALLER_POS_CRM_VERSION||request.saleId!==saleId)return 'ignored';
  if(request.completedAt||request.skippedAt)return 'replayed';
  const uid=request.actor,channel=request.channel,customerId=request.customerId,number=request.mobile,issued=when(sale.createdAt),prepared=when(request.createdAt);
  if(!id(uid)||!id(customerId)||typeof channel!=='string'||!CHANNELS.has(channel)||typeof number!=='string'||mobile(number)!==number||sale.createdBy!==uid||sale.channel!==channel||sale.transactionChannel!==channel||sale.status!=='completed'||sale.customerId!==customerId||mobile(sale.customerMobile)!==number||issued===null||prepared===null||issued<prepared||issued-prepared>30*60*1000||sale.lastEditHistoryId||sale.cancelledAt||sale.creditNoteAmount||typeof sale.invoiceNo!=='string'||!sale.invoiceNo||!id(sale.invoiceSequenceId)||!Number.isSafeInteger(sale.invoiceSequenceNumber)||sale.invoiceSequenceNumber<=0||typeof sale.total!=='number'||!Number.isFinite(sale.total)||sale.total<0||!Array.isArray(sale.items)||sale.items.length===0||sale.items.length>200||sale.items.some((x:any)=>typeof x.productName!=='string'||!x.productName||typeof x.quantity!=='number'||x.quantity<=0||typeof x.lineTotal!=='number'||!Number.isFinite(x.lineTotal)||x.lineTotal<0)||Math.abs(minus(sale.items.reduce((n:number,x:any)=>n+x.lineTotal,0))-sale.total)>.01)return 'invalid';
  const [actor,customerSnap,seqSnap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('invoiceSequences/'+sale.invoiceSequenceId))]);
  const customer=customerSnap.data(),seq=seqSnap.data(),purchaseAt=when(customer?.lastPurchaseAt);
  if(!active(actor.data())||!customer||String(customer.status??'active')!=='active'||mobile(customer.mobile)!==number||(customer.mobileNormalized&&mobile(customer.mobileNormalized)!==number)||!text(customer.name)||!Number.isSafeInteger(customer.totalOrders)||customer.totalOrders<1||purchaseAt===null||purchaseAt<issued||(purchaseAt===issued&&(customer.lastInvoiceNo!==sale.invoiceNo||customer.updatedBy!==uid))||!seq||seq.series!==channel||!Number.isSafeInteger(seq.lastNumber)||seq.lastNumber<sale.invoiceSequenceNumber||(seq.lastNumber===sale.invoiceSequenceNumber&&(seq.lastSaleId!==saleId||seq.lastInvoiceNo!==sale.invoiceNo)))return 'invalid';
  tx.update(requestRef,{skippedAt:FieldValue.serverTimestamp(),skipReason:'whatsapp_only_lead_intake'});
  return 'skipped';
 });
}
export const materializeTelecallerPosFollowUp=onDocumentCreated({document:'sales/{saleId}',region:'asia-south1',serviceAccount:RUNTIME,retry:true},async event=>{
 if(event.data?.data().crmFollowUpMaterialization===TELECALLER_POS_CRM_VERSION){
  const status=await materializeTelecallerPosCrm(getFirestore(),event.params.saleId);
  if(status==='invalid')console.warn('POS CRM materialization evidence requires review',{saleId:event.params.saleId});
 }
});
