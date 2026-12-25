import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {lookupInboxCustomer} from './customerContextIdentity.js';
import {enqueueOriginalInvoice} from './invoiceOutboxRuntime.js';
import {INVOICE_TEMPLATE_NAME} from './manualTemplateMedia.js';
import {createHash} from 'node:crypto';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
export async function manualInvoiceAttachment(input:any,phoneNumberId:string){
 const db=getFirestore(),to=String(input.to??'');
 if(!/^91[6-9]\d{9}$/.test(to)||input.conversationId!==hash(phoneNumberId+':'+to))throw new HttpsError('invalid-argument','Open the current customer chat again.');
 const identity=await lookupInboxCustomer(db,to,input.conversationId);
 if(!identity.customer)throw new HttpsError('failed-precondition','A unique verified CRM customer is required to attach an invoice.');
 const customerId=identity.customer.id;
 const gate=(await db.doc('whatsappInvoiceConfig/delivery').get()).data();
 if(gate?.enabled!==true||gate.phoneNumberId!==phoneNumberId||gate.templateName!==INVOICE_TEMPLATE_NAME||gate.templateId!==input.templateId||gate.templateLanguage!==input.language)throw new HttpsError('failed-precondition','The approved invoice delivery configuration is not active.');
 if(input.action==='listInvoiceAttachments'){
  const cutoff=Date.now()-86400000;
  const sales=await db.collection('sales').where('customerId','==',customerId).limit(200).get();
  const recent=sales.docs.filter(d=>{const s=d.data();return s.status==='completed'&&['store','exhibition'].includes(s.channel)&&s.paymentStatus==='paid'&&s.invoiceIssuedAt instanceof Timestamp&&s.invoiceIssuedAt.toMillis()>=cutoff&&s.invoiceIssuedAt.toMillis()>=gate.enabledAt.toMillis();}).sort((a,b)=>b.data().invoiceIssuedAt.toMillis()-a.data().invoiceIssuedAt.toMillis()).slice(0,30);
  const invoices=await Promise.all(recent.map(async d=>{const s=d.data(),job=(await db.doc('whatsappInvoiceOutbox/'+d.id).get()).data();return {id:d.id,invoiceNo:String(s.invoiceNo??''),issuedAt:s.invoiceIssuedAt.toDate().toISOString(),state:job?String(job.state??'recorded'):'available'};}));
  return {invoices};
 }
 if(input.action!=='queueInvoiceAttachment'||!id(input.saleId))throw new HttpsError('invalid-argument','Choose a valid invoice.');
 // Authorization and exact recipient must hold within the same transaction that
 // reserves the original. The ordinary worker retains consent, STOP and retry checks.
 const result=await enqueueOriginalInvoice(db,input.saleId,Timestamp.now(),{customerId,waId:to,templateId:input.templateId,templateName:INVOICE_TEMPLATE_NAME,templateLanguage:input.language});
 if(!result.queued){
  if(['already-recorded','original-reserved'].includes(result.reason))return {queued:false,alreadyRecorded:true};
  throw new HttpsError('failed-precondition','This invoice cannot be attached safely ('+result.reason+'). No additional message was queued.');
 }
 return {queued:true};
}
