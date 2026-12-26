import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

// A narrow migration of existing post-sale exhibition conversion for CRM
// management staff who created the completed POS sale. No sale, stock, wallet,
// payment, customer master, sequence, lead assignment or actual billing writes.
const roles=new Set(['super_admin','owner','manager','marketing']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&v.length<=max;
const mobile=(v:unknown)=>{let n=String(v??'').replace(/\D/g,'');if(n.length===12&&n.startsWith('91'))n=n.slice(2);if(n.length===11&&n.startsWith('0'))n=n.slice(1);return n;};
const amount=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e9&&Math.abs(v*100-Math.round(v*100))<0.00001;
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const round=(v:number)=>Math.round(v*100)/100;

export const reconcilePosExhibitionConversion=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','CRM management access required for this conversion.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).join(',')!=='saleId'||!idOk(d.saleId))throw new HttpsError('invalid-argument','Select the completed exhibition invoice.');
 const saleRef=db.collection('sales').doc(d.saleId),receipt=db.collection('posExhibitionConversionRequests').doc(hash(d.saleId));
 return db.runTransaction(async tx=>{
  const [a,s,r]=await Promise.all([tx.get(actor),tx.get(saleRef),tx.get(receipt)]);
  const p=a.data(),sale=s.data();
  if(!allowed(p)||!sale||sale.createdBy!==uid)throw new HttpsError('permission-denied','This sale is not available for conversion.');
  if(r.exists){
   const previous=r.data()!;
   if(previous.saleId!==saleRef.id||previous.uid!==uid||previous.invoiceNo!==sale.invoiceNo||typeof previous.leadId!=='string')throw new HttpsError('failed-precondition','Existing conversion requires review.');
   return {saved:true,replayed:true,leadId:previous.leadId};
  }
  if(sale.status!=='completed'||sale.channel!=='exhibition'||sale.transactionChannel!=='exhibition'||sale.acquisitionSource!=='exhibition'||!(sale.createdAt instanceof Timestamp)||Date.now()-sale.createdAt.toMillis()>24*60*60*1000||sale.createdAt.toMillis()>Date.now()+60000||sale.lastEditHistoryId||sale.lastCreditNoteId||sale.lastSalesReturnId||Number(sale.creditNoteAmount??0)!==0||!text(sale.invoiceNo,80)||!/^EX-\d{4}-\d{2}\/\d{6,}$/.test(sale.invoiceNo)||!idOk(sale.customerId)||!amount(sale.subtotal)||!amount(sale.total)||sale.total!==sale.subtotal||!text(sale.customerName,200)||!sale.customerName.trim()||!/^\d{10}$/.test(mobile(sale.customerMobile))||!text(sale.customerAlternateMobile??'',40)||!text(sale.exhibitionId??'',150)||!text(sale.exhibitionName,200)||!sale.exhibitionName.trim()||!text(sale.exhibitionVenue,300)||!text(sale.exhibitionCity,200)||!text(sale.exhibitionStartDate,10)||!/^\d{4}-\d{2}-\d{2}$/.test(sale.exhibitionStartDate)||!Array.isArray(sale.items)||!sale.items.length||sale.items.length>200)throw new HttpsError('failed-precondition','Only a recent, unchanged completed exhibition sale with verified customer details is eligible.');
  if(sale.items.some((row:any)=>!row||!text(row.productName,200)))throw new HttpsError('failed-precondition','Sale items require review.');
  const cid=sale.customerId,number=mobile(sale.customerMobile),eventId=sale.exhibitionId??'',eventKey=(eventId||sale.exhibitionName+'_'+sale.exhibitionStartDate).toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
  if(!eventKey)throw new HttpsError('failed-precondition','Exhibition identity requires review.');
  const leadId='exh_'+eventKey+'_'+cid,leadNo='EXH-'+sale.exhibitionStartDate.replace(/-/g,'')+'-'+cid.slice(-6).toUpperCase(),leadRef=db.collection('leads').doc(leadId);
  const [cust,record,matchingSales,returns,credits,edits]=await Promise.all([
   tx.get(db.collection('customers').doc(cid)),tx.get(leadRef),tx.get(db.collection('sales').where('invoiceNo','==',sale.invoiceNo).limit(2)),
   tx.get(db.collection('salesReturns').where('saleId','==',saleRef.id).limit(1)),
   tx.get(db.collection('customerCreditNotes').where('saleId','==',saleRef.id).limit(1)),
   tx.get(db.collection('salesEditHistory').where('saleId','==',saleRef.id).limit(1))
  ]);
  // Older adjustment records need not have the current marker fields on the sale.
  if(!returns.empty||!credits.empty||!edits.empty)throw new HttpsError('failed-precondition','Linked invoice correction or return requires review.');
  const customer=cust.data();
  if(!customer||mobile(customer.mobileNormalized||customer.mobile)!==number||mobile(customer.mobile)!==number||matchingSales.size!==1||matchingSales.docs[0].id!==saleRef.id)throw new HttpsError('failed-precondition','Customer or invoice identity requires review.');
  const stamp=FieldValue.serverTimestamp(),l=record.data();
  if(l){
   if(l.source!=='Exhibition'||l.leadNo!==leadNo||l.customerId!==cid||mobile(l.mobile)!==number||(l.exhibitionId??'')!==eventId||(!eventId&&l.exhibitionName!==sale.exhibitionName)||!['new','contacted','follow_up','converted','lost'].includes(l.stage)||!amount(l.estimatedValue)||!Array.isArray(l.convertedInvoiceNos)||l.convertedInvoiceNos.length>=1000||l.convertedInvoiceNos.some((x:unknown)=>!text(x,80))||new Set(l.convertedInvoiceNos).size!==l.convertedInvoiceNos.length)throw new HttpsError('failed-precondition','Existing exhibition lead requires review.');
   if(!l.convertedInvoiceNos.includes(sale.invoiceNo)){
    if(l.convertedInvoiceNos.length){
     // An older uncounted invoice must not overwrite the latest invoice pointers.
     if(!idOk(l.latestSaleId)||!text(l.latestInvoiceNo,80)||!l.convertedInvoiceNos.includes(l.latestInvoiceNo))throw new HttpsError('failed-precondition','Latest conversion evidence requires review.');
     const latest=(await tx.get(db.collection('sales').doc(l.latestSaleId))).data();
     if(!latest||latest.invoiceNo!==l.latestInvoiceNo||latest.customerId!==cid||latest.channel!=='exhibition'||(latest.exhibitionId??'')!==eventId||!(latest.createdAt instanceof Timestamp)||latest.createdAt.toMillis()>sale.createdAt.toMillis())throw new HttpsError('failed-precondition','Out-of-order conversion evidence requires review.');
    }
    const next=round(l.estimatedValue+sale.subtotal);
    if(!amount(next))throw new HttpsError('failed-precondition','Lead value requires review.');
    tx.update(leadRef,{stage:'converted',estimatedValue:next,latestInvoiceNo:sale.invoiceNo,latestSaleId:saleRef.id,convertedInvoiceNos:[...l.convertedInvoiceNos,sale.invoiceNo],convertedAt:l.convertedAt??stamp,convertedBy:l.convertedBy??uid,updatedAt:stamp,updatedBy:uid});
   }
  }else{
   tx.create(leadRef,{leadNo,name:sale.customerName.trim(),mobile:number,alternateMobile:(sale.customerAlternateMobile??'').trim(),email:'',address:'',city:'',state:'',pincode:'',postOffice:'',customerType:'retail',interest:sale.items.map((x:any)=>x.productName).join(', ').slice(0,500),source:'Exhibition',stage:'converted',priority:'normal',assignedTo:String(p?.displayName??p?.name??'Exhibition Team'),assignedToUid:uid,followUpDate:'',estimatedValue:sale.subtotal,notes:'Exhibition customer converted. Event: '+sale.exhibitionName+'; Venue: '+sale.exhibitionVenue+'.',customerId:cid,exhibitionId:eventId,exhibitionName:sale.exhibitionName,exhibitionVenue:sale.exhibitionVenue,exhibitionCity:sale.exhibitionCity,latestInvoiceNo:sale.invoiceNo,latestSaleId:saleRef.id,convertedInvoiceNos:[sale.invoiceNo],convertedAt:stamp,convertedBy:uid,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  }
  tx.create(receipt,{saleId:saleRef.id,uid,invoiceNo:sale.invoiceNo,leadId,createdAt:stamp});
  return {saved:true,replayed:false,leadId};
 });
});
