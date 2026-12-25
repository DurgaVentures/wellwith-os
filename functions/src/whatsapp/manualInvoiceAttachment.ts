import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {lookupInboxCustomer} from './customerContextIdentity.js';
import {enqueueOriginalInvoice} from './invoiceOutboxRuntime.js';
import {INVOICE_TEMPLATE_NAME} from './manualTemplateMedia.js';
import {createHash} from 'node:crypto';
import {chatInvoicePermissionStatus,recordChatInvoicePermission} from './chatInvoicePermission.js';
import {historyDate} from './customerOrderHistory.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const reasonMessages:Record<string,string>={
 'not-final':'This invoice is not a completed, valid bill.',
 'edited-invoice':'This bill was edited; the revised invoice needs review before delivery.',
 'issue-timestamp':'The original invoice issue time could not be verified.',
 'outside-delivery-window':'This invoice is outside the current original-delivery window.',
 'sale-version':'The invoice version could not be verified.',
 'sale-review':'This invoice requires review before delivery. Select and check it in the updated app.',
 'issue-review':'Invoice numbering or the original seller details could not be verified.',
 'settlement-review':'This bill is not fully reconciled as paid.',
 'duplicate-invoice-number':'More than one bill uses this invoice number. Review in Sales Register.',
 'permission':'Invoice permission is missing or expired. Obtain and record the customer’s permission first.',
 'stop':'The customer has opted out of invoice messages.',
 'identity':'The invoice and WhatsApp customer identity do not match uniquely.',
 'proof':'The existing invoice permission proof could not be verified.',
 'not-prospective':'The recorded permission does not cover this invoice.',
 'disabled':'Invoice delivery permission is not active for this bill.',
 'delivery-disabled':'Automatic invoice delivery configuration is not active.',
 'projection-review':'The bill’s stored tax totals or invoice details need review.',
 'recipient-or-template':'The selected invoice or approved template no longer matches this chat.',
 'review-stale':'The invoice or permission changed after review. Select and check it again.',
 'already-recorded':'Invoice delivery has already been recorded. No duplicate will be sent.',
 'original-reserved':'An original invoice delivery is already reserved. No duplicate will be sent.'
};
const reasonText=(reason:string)=>reasonMessages[reason]??'This invoice needs review before delivery.';
export async function manualInvoiceAttachment(input:any,phoneNumberId:string,staffUid:string){
 const db=getFirestore(),to=String(input.to??'');
 if(!/^91[6-9]\d{9}$/.test(to)||input.conversationId!==hash(phoneNumberId+':'+to))throw new HttpsError('invalid-argument','Open the current customer chat again.');
 const identity=await lookupInboxCustomer(db,to,input.conversationId);
 if(!identity.customer)throw new HttpsError('failed-precondition','A unique verified CRM customer is required to attach an invoice.');
 const customerId=identity.customer.id;
 const gate=(await db.doc('whatsappInvoiceConfig/delivery').get()).data();
 if(gate?.enabled!==true||gate.phoneNumberId!==phoneNumberId||gate.templateName!==INVOICE_TEMPLATE_NAME||gate.templateId!==input.templateId||gate.templateLanguage!==input.language)throw new HttpsError('failed-precondition','The approved invoice delivery configuration is not active.');
 if(input.action==='listInvoiceAttachments'){
  // Listing and transport eligibility are deliberately independent. Show all
  // numbered bills for this verified customer, without broadening send gates.
  const now=Date.now(),cutoff=now-86400000;
  const sales=await db.collection('sales').where('customerId','==',customerId).get();
  const numbered=sales.docs.filter(d=>typeof d.data().invoiceNo==='string'&&d.data().invoiceNo.trim());
  const invoices=await Promise.all(numbered.map(async d=>{
   const s=d.data();
   const recent=s.status==='completed'&&['store','exhibition'].includes(s.channel)&&s.paymentStatus==='paid'&&s.invoiceIssuedAt instanceof Timestamp&&s.invoiceIssuedAt.toMillis()>=cutoff&&s.invoiceIssuedAt.toMillis()<=now&&s.invoiceIssuedAt.toMillis()>=gate.enabledAt.toMillis();
   // Only potentially sendable originals require a second read. Historical
   // rows remain visible without unnecessary outbox reads or send eligibility.
   const job=recent?(await db.doc('whatsappInvoiceOutbox/'+d.id).get()).data():undefined;
   return {id:d.id,invoiceNo:s.invoiceNo,issuedAt:historyDate(s.invoiceIssuedAt)||historyDate(s.createdAt)||historyDate(s.invoiceDate)||historyDate(s.date),channel:String(s.channel??s.transactionChannel??''),status:String(s.status??''),paymentStatus:String(s.paymentStatus??''),state:recent?(job?String(job.state??'recorded'):'available'):'history-only',requiresReview:recent&&!job};
  }));
  invoices.sort((a,b)=>b.issuedAt.localeCompare(a.issuedAt)||a.id.localeCompare(b.id));
  return {invoices};
 }
 if(!['queueInvoiceAttachment','previewInvoiceAttachment','recordInvoiceChatPermission'].includes(input.action)||!id(input.saleId))throw new HttpsError('invalid-argument','Choose a valid invoice.');
 if(input.reviewVersion!==undefined&&!/^[a-f0-9]{64}$/.test(String(input.reviewVersion)))throw new HttpsError('invalid-argument','Check the selected invoice again.');
 const context={conversationId:input.conversationId,waId:to,customerId,saleId:input.saleId,phoneNumberId,templateId:input.templateId,templateLanguage:input.language};
 if(input.action==='recordInvoiceChatPermission'){
  return recordChatInvoicePermission(db,staffUid,context,{requestId:input.requestId,priorRevision:input.priorRevision,attested:input.attested,method:input.method});
 }
 const preview=input.action==='previewInvoiceAttachment';
 // Authorization and exact recipient must hold within the same transaction that
 // reserves the original. The ordinary worker retains consent, STOP and retry checks.
 const result=await enqueueOriginalInvoice(db,input.saleId,Timestamp.now(),{customerId,waId:to,templateId:input.templateId,templateName:INVOICE_TEMPLATE_NAME,templateLanguage:input.language,...(preview?{preview:true}:{reviewVersion:input.reviewVersion})});
 if(preview){
  if(result.reason==='review-ready'&&'reviewVersion' in result&&'invoiceNo' in result&&'stockPending' in result)return {eligible:true,reviewVersion:result.reviewVersion,invoiceNo:result.invoiceNo,stockPending:result.stockPending};
  const permissionCapture=result.reason==='permission'?await chatInvoicePermissionStatus(db,staffUid,context):undefined;
  return {eligible:false,reason:result.reason,message:reasonText(result.reason),...(permissionCapture?{permissionCapture}:{})};
 }
 if(!result.queued){
  if(['already-recorded','original-reserved'].includes(result.reason))return {queued:false,alreadyRecorded:true};
  throw new HttpsError('failed-precondition',reasonText(result.reason)+' No additional message was queued.');
 }
 return {queued:true};
}
