import {createHash} from 'node:crypto';
import {HttpsError} from 'firebase-functions/v2/https';
import {type Firestore} from 'firebase-admin/firestore';
import {lookupInboxCustomer} from './customerContextIdentity.js';
import {invoicePrintModel} from './invoicePrintModel.js';
import {renderInvoicePdf} from './invoicePdfRenderer.js';
import {retrieveInboundMedia} from './inboundMedia.js';
import {verifyArchiveBytes} from './deliveredInvoiceDateEvidence.js';

const digest=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const numeric=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,40}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const successful=(v:unknown)=>['sent','delivered','read'].includes(String(v));
const notFound=()=>new HttpsError('not-found','No sent PDF is available for this exact message.');
const cleanedName=(v:unknown)=>typeof v==='string'?(v.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g,'_').trim().slice(0,100).replace(/\.pdf$/i,'')||'document')+'.pdf':'document.pdf';

/** Resolve only a stored outbound template in the existing authorized inbox.
 * No arbitrary media ID, sale ID, recipient, provider URL, resend or write. */
export async function retrieveSentTemplatePdf(db:Firestore,conversationId:unknown,messageId:unknown,phoneId:string,token:string,fetcher:typeof fetch=fetch,render=renderInvoicePdf){
 if(!hex(conversationId)||!hex(messageId))throw new HttpsError('invalid-argument','Invalid message reference.');
 const ref=db.doc('whatsappConversations/'+conversationId);
 const [cs,ms]=await Promise.all([ref.get(),ref.collection('messages').doc(messageId).get()]);
 const c=cs.data(),m=ms.data(),content=m?.content;
 if(!c||!m||c.phoneNumberId!==phoneId||m.phoneNumberId!==phoneId||typeof c.waId!=='string'||digest(phoneId+':'+c.waId)!==conversationId||m.waId!==c.waId||
 typeof m.wamid!=='string'||digest(phoneId+':'+m.wamid)!==messageId||m.direction!=='outbound'||m.type!=='template'||content?.type!=='template'||!successful(m.status)||typeof content.documentName!=='string'||!content.documentName.toLowerCase().endsWith('.pdf'))throw notFound();
 const filename=cleanedName(content.documentName);
 const download=async(mediaId:string,expected:string)=>{
   const file=await retrieveInboundMedia({mediaId,type:'document',fileName:filename,mimeType:'application/pdf'},phoneId,token,fetcher);
   if(digest(Buffer.from(file.base64,'base64'))!==expected)throw new HttpsError('data-loss','The sent attachment integrity check failed.');
   return {...file,source:'original' as const};
 };
 if(m.invoiceOutboxId===undefined){
   if(content.attachmentType!=='document'||!numeric(content.mediaId)||!hex(content.mediaSha256))throw new HttpsError('not-found','The original manually attached PDF was not retained for this message.');
   return download(content.mediaId,content.mediaSha256);
 }
 if(!id(m.invoiceOutboxId))throw notFound();
 const [js,ls]=await Promise.all([db.doc('whatsappInvoiceOutbox/'+m.invoiceOutboxId).get(),db.doc('whatsappInvoiceProviderMessages/'+messageId).get()]);
 const job=js.data(),link=ls.data();
 if(!job||!link||!id(job.saleId)||!hex(job.attemptId)||link.attemptId!==job.attemptId||job.providerMessageId!==m.wamid||!successful(job.state)||
 !(job.kind==='original'&&job.saleId===m.invoiceOutboxId||job.kind==='resend'&&job.jobId===m.invoiceOutboxId&&/^resend_[a-f0-9]{64}$/.test(m.invoiceOutboxId))||job.templateName!==content.name||job.templateLanguage!==content.language||!id(job.customerId))throw notFound();
 const attempt=(await db.doc('whatsappInvoiceSendAttempts/'+job.attemptId).get()).data();
 if(!attempt||attempt.attemptId!==job.attemptId||attempt.saleId!==job.saleId||(attempt.jobId??attempt.saleId)!==m.invoiceOutboxId||attempt.phoneNumberId!==phoneId||attempt.recipientHash!==digest(c.waId))throw notFound();
 const identity=await lookupInboxCustomer(db,c.waId,conversationId);
 if(identity.status!=='verified'||identity.customer.id!==job.customerId)throw new HttpsError('permission-denied','The invoice customer cannot be uniquely verified in this conversation.');
 // Archive lookup is permitted only after all existing exact chat, provider,
 // attempt, customer and role/line checks above. It NEVER returns a revised PDF.
 if(job.kind==='original'){
  const transferArchive=await db.doc('issuedExhibitionReplacementArchives/'+job.saleId).get();
  if(transferArchive.exists){
   const a=transferArchive.data();
   const [original,audit,replacement]=await Promise.all([
    db.doc('sales/'+job.saleId).get(),
    db.doc('invoiceCancellationAudits/'+job.saleId).get(),
    id(a?.replacementSaleId)?db.doc('sales/'+a.replacementSaleId).get():Promise.resolve(undefined)
   ]);
   const o=original.data(),r=audit.data(),n=replacement?.data();
   if(!a||a.saleId!==job.saleId||a.invoiceNo!==job.invoiceNo||a.customerId!==job.customerId||
     a.attemptId!==job.attemptId||a.providerMessageId!==m.wamid||a.conversationId!==conversationId||
     a.messageId!==messageId||a.phoneNumberId!==phoneId||a.accountId!==attempt.accountId||a.recipientHash!==attempt.recipientHash||
     a.pdfMediaId!==job.pdfMediaId||a.pdfSha256!==job.pdfSha256||a.modelDigest!==job.modelDigest||
     !hex(a.proofDigest)||!o||o.status!=='cancelled'||o.invoiceNo!==a.invoiceNo||
     o.replacementSaleId!==a.replacementSaleId||o.replacementInvoiceNo!==a.replacementInvoiceNo||
     !n||n.replacesSaleId!==job.saleId||n.replacesInvoiceNo!==job.invoiceNo||n.invoiceNo!==a.replacementInvoiceNo||
     !r||r.correctionType!=='store_to_exhibition'||r.saleId!==job.saleId||r.invoiceNo!==job.invoiceNo||r.originalPdfArchived!==true||r.originalPdfArchiveId!==job.saleId||
     r.originalPdfMetadataProofDigest!==a.proofDigest||r.originalPdfSha256!==a.pdfSha256||
     r.replacementSaleId!==a.replacementSaleId||r.replacementInvoiceNo!==a.replacementInvoiceNo||
     !verifyArchiveBytes(a.bytes,a.pdfSha256))
    throw new HttpsError('data-loss','The preserved original invoice PDF could not be verified.');
   return {base64:a.bytes.toString('base64'),mimeType:'application/pdf',fileName:filename,source:'original' as const};
  }
  const transferAudit=(await db.doc('invoiceCancellationAudits/'+job.saleId).get()).data();
  if(transferAudit?.correctionType==='store_to_exhibition'&&transferAudit.originalPdfArchived===true)throw new HttpsError('data-loss','The preserved original invoice PDF is missing.');
  const archiveSnap=await db.doc('whatsappOriginalInvoiceDateArchives/'+job.saleId).get();
  if(archiveSnap.exists){
   const a=archiveSnap.data(),sale=(await db.doc('sales/'+job.saleId).get()).data();
   const audit=hex(a?.correctionId)?(await db.doc('salesEditHistory/'+a.correctionId).get()).data():undefined;
   if(!a||a.saleId!==job.saleId||a.invoiceNo!==job.invoiceNo||a.customerId!==job.customerId||
      a.attemptId!==job.attemptId||a.providerMessageId!==m.wamid||a.conversationId!==conversationId||
      a.messageId!==messageId||a.phoneNumberId!==phoneId||a.recipientHash!==attempt.recipientHash||
      a.pdfMediaId!==job.pdfMediaId||a.pdfSha256!==job.pdfSha256||a.modelDigest!==job.modelDigest||
      !hex(a.proofDigest)||!sale||sale.saleDateCorrectionId!==a.correctionId||sale.invoiceNo!==a.invoiceNo||
      sale.saleDate!==a.correctedSaleDate||sale.invoiceIssueDate!==a.originalIssueDate||
      !audit||audit.correctionType!=='actual_sale_date_only'||audit.archiveId!==job.saleId||
      audit.deliveryProofDigest!==a.proofDigest||audit.originalPdfSha256!==a.pdfSha256||
      audit.before?.saleDate!==a.originalSaleDate||audit.after?.saleDate!==a.correctedSaleDate||
      !verifyArchiveBytes(a.bytes,a.pdfSha256))
    throw new HttpsError('data-loss','The preserved original invoice PDF could not be verified.');
   return {base64:a.bytes.toString('base64'),mimeType:'application/pdf',fileName:filename,source:'original' as const};
  }
 }
 if(numeric(job.pdfMediaId)&&hex(job.pdfSha256)){
  try{return await download(job.pdfMediaId,job.pdfSha256);}catch(error){if(!(error instanceof HttpsError)||error.code!=='not-found')throw error;}
 }
 // Earlier automatic sends did not retain the uploaded file reference. Produce
 // only a clearly labelled verified copy of the original print model, never a
 // current invoice with different content or an invented attachment.
 const sale=(await db.doc('sales/'+job.saleId).get()).data();
 if(!sale||sale.customerId!==job.customerId||sale.invoiceNo!==job.invoiceNo||!hex(job.modelDigest)||!job.sellerSnapshot)throw notFound();
 let model:ReturnType<typeof invoicePrintModel>;
 try{model=invoicePrintModel(sale,job.sellerSnapshot);}catch{throw notFound();}
 if(digest(JSON.stringify(model))!==job.modelDigest)throw new HttpsError('failed-precondition','The original sent PDF was not retained and its invoice details have changed. An incorrect copy will not be shown.');
 let pdf:Buffer;try{pdf=await render(model);}catch{throw new HttpsError('unavailable','The verified invoice copy could not be rendered.');}
 if(pdf.length>20*1024*1024||pdf.length<100||pdf.subarray(0,5).toString()!=='%PDF-')throw new HttpsError('data-loss','Invalid verified invoice copy.');
 return {base64:pdf.toString('base64'),mimeType:'application/pdf',fileName:filename,source:'verified-copy' as const};
}
