import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction,type DocumentSnapshot,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {invoicePrintModel} from './invoicePrintModel.js';
import {retrieveInboundMedia} from './inboundMedia.js';

const sha=(v:string|Buffer)=>createHash('sha256').update(v).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const numberId=(v:unknown):v is string=>typeof v==='string'&&/^\d{1,40}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const terminal=(v:unknown)=>v==='delivered'||v==='read';
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
function unable(message:string):never{throw new HttpsError('failed-precondition',message);}
const MAX_ARCHIVE_BYTES=700*1024; // margin below Firestore's 1 MiB document limit
const token=(s:DocumentSnapshot)=>[s.id,s.updateTime?.seconds,s.updateTime?.nanoseconds];
export type DeliveredDateEvidence={
 saleId:string;invoiceNo:string;state:'delivered'|'read';customerId:string;attemptId:string;
 providerMessageId:string;conversationId:string;messageId:string;phoneNumberId:string;accountId:string;
 recipientHash:string;pdfMediaId:string;pdfSha256:string;modelDigest:string;originalSaleDate:string;
 originalIssueDate:string;proofDigest:string;
};
export function verifyArchiveBytes(bytes:unknown,expected:unknown):bytes is Buffer{
 return Buffer.isBuffer(bytes)&&bytes.length>=100&&bytes.length<=MAX_ARCHIVE_BYTES&&
   bytes.subarray(0,5).toString('ascii')==='%PDF-'&&hex(expected)&&sha(bytes)===expected;
}

/** Verify exactly one delivered/read ORIGINAL, with signed status, invoice
 * version, recipient and immutable published PDF digest. No writes, no provider call. */
export async function checkDeliveredDateEvidence(db:Firestore,tx:Transaction,snap:DocumentSnapshot,s:DocumentData):Promise<DeliveredDateEvidence>{
 const saleId=snap.id,invoiceNo=s.invoiceNo,number=mobile(s.customerMobile),waId='91'+number;
 if(!id(saleId)||typeof invoiceNo!=='string'||!number||!id(s.customerId)||!snap.updateTime)
  unable('Original delivered invoice identity needs review.');
 const [reserve,original,outboxes,attempts]=await Promise.all([
  tx.get(db.doc('whatsappInvoiceOriginals/'+sha(invoiceNo))),
  tx.get(db.doc('whatsappInvoiceOutbox/'+saleId)),
  tx.get(db.collection('whatsappInvoiceOutbox').where('saleId','==',saleId).limit(2)),
  tx.get(db.collection('whatsappInvoiceSendAttempts').where('saleId','==',saleId).limit(2))
 ]);
 const reservation=reserve.data(),job=original.data();
 if(!reservation||reservation.kind!=='original'||reservation.saleId!==saleId||
    !job||job.kind!=='original'||job.saleId!==saleId||job.invoiceNo!==invoiceNo||job.customerId!==s.customerId||
    job.latestResendJobId!==undefined||outboxes.size!==1||outboxes.docs[0].id!==saleId||
    attempts.size!==1||!hex(job.attemptId)||attempts.docs[0].id!==job.attemptId)
  unable('A single matching original delivery is required. Reservation-only, multiple or resent documents need finance review.');
 if(!terminal(job.state)||job.needsReview!==false||!(job.providerStatusAt instanceof Timestamp)||
    !(job.providerStatusUpdatedAt instanceof Timestamp)||!(job.sendingAt instanceof Timestamp)||
    job.providerStatusAt.toMillis()<job.sendingAt.toMillis()-300000||job.providerStatusAt.toMillis()>Date.now()+300000)
  unable('Original invoice delivery is not confirmed delivered/read. Resolve its existing delivery before adjustment.');
 if(!(job.saleVersion instanceof Timestamp)||!job.saleVersion.isEqual(snap.updateTime!)||
    !hex(job.modelDigest)||!job.sellerSnapshot||!numberId(job.pdfMediaId)||!hex(job.pdfSha256))
  unable('The exact original sale version or original PDF digest is unavailable. Preserve the original invoice.');
 let modelDigest='';
 try{modelDigest=sha(JSON.stringify(invoicePrintModel(s,job.sellerSnapshot)));}catch{/* reject mismatched or unverified original */}
 if(modelDigest!==job.modelDigest)unable('Original frozen invoice print evidence does not match.');
 const attemptSnap=attempts.docs[0],attempt=attemptSnap.data();
 if(attempt.attemptId!==job.attemptId||attempt.saleId!==saleId||attempt.jobId!==undefined||
    !numberId(attempt.phoneNumberId)||!numberId(attempt.accountId)||attempt.recipientHash!==sha(waId)||
    !(attempt.createdAt instanceof Timestamp)||job.providerStatusAt.toMillis()<attempt.createdAt.toMillis()-300000||
    typeof job.providerMessageId!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(job.providerMessageId))
   unable('Original provider attempt or recipient evidence is incomplete.');
 const conversationId=sha(attempt.phoneNumberId+':'+waId),messageId=sha(attempt.phoneNumberId+':'+job.providerMessageId);
 const [link,conversation,message,customer,canonical]=await Promise.all([
  tx.get(db.doc('whatsappInvoiceProviderMessages/'+messageId)),
  tx.get(db.doc('whatsappConversations/'+conversationId)),
  tx.get(db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId)),
  tx.get(db.doc('customers/'+s.customerId)),
  tx.get(db.collection('customers').where('mobileNormalized','==',number).limit(2))
 ]);
 const c=conversation.data(),m=message.data(),cust=customer.data(),map=link.data();
 if(!map||map.attemptId!==job.attemptId||!c||c.phoneNumberId!==attempt.phoneNumberId||c.waId!==waId||
    !m||m.invoiceOutboxId!==saleId||m.direction!=='outbound'||m.type!=='template'||m.content?.type!=='template'||
    m.content.name!==job.templateName||m.content.language!==job.templateLanguage||typeof m.content.documentName!=='string'||
    !m.content.documentName.toLowerCase().endsWith('.pdf')||m.wamid!==job.providerMessageId||m.waId!==waId||
    m.phoneNumberId!==attempt.phoneNumberId||m.status!==job.state||
    !(m.statusAt instanceof Timestamp)||!m.statusAt.isEqual(job.providerStatusAt)||
    !(m.messageAt instanceof Timestamp)||!m.messageAt.isEqual(job.sendingAt))
   unable('Original delivered WhatsApp message evidence is missing or conflicting.');
 if(!cust||cust.status!=='active'||mobile(cust.mobile)!==number||cust.mobileNormalized!==number||
    canonical.size!==1||canonical.docs[0].id!==s.customerId)
   unable('Original invoice customer identity is no longer unique and verified.');
 const aliases=[number,'91'+number,'+91'+number,'0'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
 const others=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('customers').where(k,'in',aliases).limit(2))));
 if(others.some(q=>q.docs.some(x=>x.id!==s.customerId)))unable('Original invoice customer mobile has conflicting identities.');
 const evidence={
  saleId,invoiceNo,state:job.state as 'delivered'|'read',customerId:s.customerId,attemptId:job.attemptId,
  providerMessageId:job.providerMessageId,conversationId,messageId,phoneNumberId:attempt.phoneNumberId,
  accountId:attempt.accountId,recipientHash:attempt.recipientHash,pdfMediaId:job.pdfMediaId,pdfSha256:job.pdfSha256,
  modelDigest:job.modelDigest,originalSaleDate:s.saleDate,originalIssueDate:s.invoiceIssueDate
 };
 // Bind exact published document/attempt/receipt versions and the original sale.
 // Unrelated chat changes do not invalidate the immutable outbound message proof.
 return {...evidence,proofDigest:sha(JSON.stringify([evidence,token(snap),token(reserve),token(original),token(attemptSnap),token(link),token(message),token(customer)]))};
}

/** Only a verified bound original provider media reference may be fetched.
 * A missing/expired attachment or reproduced PDF is NOT acceptable archive evidence. */
export async function downloadDeliveredDatePdf(evidence:DeliveredDateEvidence,phoneId:string,accessToken:string,fetcher:typeof fetch=fetch):Promise<Buffer>{
 if(phoneId!==evidence.phoneNumberId||!accessToken)unable('The original provider line is unavailable for PDF preservation.');
 let result:Awaited<ReturnType<typeof retrieveInboundMedia>>;
 try{
  result=await retrieveInboundMedia({mediaId:evidence.pdfMediaId,type:'document',fileName:'original.pdf',mimeType:'application/pdf'},phoneId,accessToken,fetcher);
 }catch(e){
  if(e instanceof HttpsError&&e.code==='not-found')unable('The exact original PDF has expired or is unavailable. No adjustment can be made safely.');
  if(e instanceof HttpsError&&e.code==='data-loss')unable('The original PDF integrity check failed. No adjustment was recorded.');
  unable('The original PDF could not be verified. No adjustment was recorded.');
 }
 const bytes=Buffer.from(result!.base64,'base64');
 if(!verifyArchiveBytes(bytes,evidence.pdfSha256))unable('The exact original PDF digest or safe archive size could not be verified. No adjustment was recorded.');
 return bytes;
}
