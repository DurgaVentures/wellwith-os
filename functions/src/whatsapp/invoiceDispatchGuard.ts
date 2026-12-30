import {readAutomationControl,automationEventAllowed,automationRevisionAllowed,automationTimestampMs} from './conversationAutomationControl.js';
import {createHash,randomUUID} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {permissionForInvoiceSale} from './invoicePermissionForSale.js';
import {invoicePrintModel} from './invoicePrintModel.js';
import {prepareInvoiceChatLog} from './invoiceChatLog.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const blocked=(reason:string)=>({ok:false,reason} as const);
/** Re-read actual bill version, template config, original reservation, permission
 * proof and STOP. Caller must not call provider from inside a transaction. */
async function guard(db:Firestore,tx:Transaction,jobId:string,now:Timestamp){
 const ref=db.doc('whatsappInvoiceOutbox/'+jobId);
 const [jobSnap,gateSnap,lineSnap]=await Promise.all([tx.get(ref),tx.get(db.doc('whatsappInvoiceConfig/delivery')),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);
 const job=jobSnap.data(),gate=gateSnap.data(),line=lineSnap.data();
 if(!job||!id(job.saleId)||!(job.kind==='original'&&job.saleId===jobId||job.kind==='resend'&&job.jobId===jobId&&/^resend_[a-f0-9]{64}$/.test(jobId)))return blocked('sale-version');
 const saleId=job.saleId,saleSnap=await tx.get(db.doc('sales/'+saleId)),sale=saleSnap.data();
 if(job.kind==='resend'){
  const o=(await tx.get(db.doc('whatsappInvoiceOutbox/'+saleId))).data();
  if(o?.kind!=='original'||o.saleId!==saleId||o.invoiceNo!==job.invoiceNo||o.customerId!==job.customerId||
     !['sent','delivered','read'].includes(o.state)||o.latestResendJobId!==jobId||o.modelDigest!==job.modelDigest||
     !(o.saleVersion instanceof Timestamp)||!(job.saleVersion instanceof Timestamp)||!o.saleVersion.isEqual(job.saleVersion))return blocked('reservation');
 }
 if(!sale||sale.status!=='completed'||sale.cancelledAt||sale.lastEditHistoryId||
   !(job.saleVersion instanceof Timestamp)||!job.saleVersion.isEqual(saleSnap.updateTime!))return blocked('sale-version');
 if(gate?.enabled!==true||gate.version!==job.deliveryConfigVersion||gate.phoneNumberId!==line?.phoneNumberId||gate.accountId!==line?.accountId||
   gate.templateId!==job.templateId||gate.templateName!==job.templateName||gate.templateLanguage!==job.templateLanguage||gate.templateBody!==job.templateBody||
   !/^\d+$/.test(String(gate.accountId??''))||!/^\d+$/.test(String(gate.phoneNumberId??''))||!/^\d+$/.test(String(gate.templateId??'')))return blocked('delivery-config');
 const reservation=(await tx.get(db.doc('whatsappInvoiceOriginals/'+hash(String(sale.invoiceNo))))).data();
 if(reservation?.saleId!==saleId||reservation.kind!=='original')return blocked('reservation');
 const permission=await permissionForInvoiceSale(db,tx,saleId,now);
 if(!permission.eligible)return blocked(permission.reason);
 if(permission.customerId!==job.customerId||permission.revision!==job.permissionRevision||
   !(job.permissionVersion instanceof Timestamp)||!permission.permissionVersion.isEqual(job.permissionVersion))return blocked('permission-version');
 const automatic=job.kind==='original'&&job.manualReviewed!==true&&typeof job.registerRequestedBy!=='string';
 const automation=automatic?await readAutomationControl(db,tx,hash(gate.phoneNumberId+':'+permission.waId)):null;
 const eventAt=automationTimestampMs(saleSnap.createTime);if(automation&&!automationEventAllowed(automation,eventAt))return blocked('conversation-automation-paused');
 let model:ReturnType<typeof invoicePrintModel>;
 try{model=invoicePrintModel(sale,job.sellerSnapshot);if(hash(JSON.stringify(model))!==job.modelDigest)return blocked('model-digest');}catch{return blocked('model');}
 const template={accountId:String(gate.accountId),templateId:String(gate.templateId),name:String(gate.templateName),language:String(gate.templateLanguage),body:String(gate.templateBody)};
 return {ok:true,ref,job,model,template,phoneNumberId:String(gate.phoneNumberId),waId:permission.waId,automation,eventAt} as const;
}
/** A lease covers PDF generation and media upload only, never the send POST.
 * Stale workers cannot transition an expired or superseded lease to sending.
 */
export async function claimInvoiceDispatch(db:Firestore,saleId:string,now=Timestamp.now()){
 if(!id(saleId))return blocked('sale');
 const attemptId=hash(saleId+':'+randomUUID());
 return db.runTransaction(async tx=>{
  const g=await guard(db,tx,saleId,now);if(!g.ok)return g;
  if(g.job.state!=='ready_for_delivery'&&!(g.job.state==='claimed'&&g.job.leaseExpiresAt instanceof Timestamp&&g.job.leaseExpiresAt.toMillis()<=now.toMillis()))return blocked('already-claimed-or-terminal');
  tx.update(g.ref,{state:'claimed',attemptId,...(g.automation?{automationClaimRevision:g.automation.revision}:{}),claimedAt:FieldValue.serverTimestamp(),leaseExpiresAt:Timestamp.fromMillis(now.toMillis()+120000)});
  return {ok:true,attemptId,model:g.model,template:g.template,phoneNumberId:g.phoneNumberId,automation:g.automation?{conversationId:hash(g.phoneNumberId+':'+g.waId),revision:g.automation.revision,eventAtMs:g.eventAt}:null} as const;
 });
}
/** Call immediately before provider message POST; once 'sending', never reclaim
 * automatically. This prevents blind duplicate messages after a crash or timeout. */
export async function markInvoiceSending(db:Firestore,saleId:string,attemptId:string,now=Timestamp.now(),attachment?:{mediaId:string;sha256:string}){
 if(!id(saleId)||!hex(attemptId)||(attachment!==undefined&&(!/^\d{1,40}$/.test(attachment.mediaId)||!hex(attachment.sha256))))return blocked('invalid');
 return db.runTransaction(async tx=>{
  const g=await guard(db,tx,saleId,now);if(!g.ok)return g;
  if(g.job.state!=='claimed'||g.job.attemptId!==attemptId||!(g.job.leaseExpiresAt instanceof Timestamp)||g.job.leaseExpiresAt.toMillis()<=now.toMillis())return blocked('lease');
  if(g.automation&&!automationRevisionAllowed(g.automation,g.job.automationClaimRevision,g.eventAt))return blocked('conversation-automation-paused');
  const attemptRef=db.doc('whatsappInvoiceSendAttempts/'+attemptId);
  const existing=await tx.get(attemptRef);if(existing.exists)return blocked('attempt-reserved');
  tx.create(attemptRef,{saleId:g.job.saleId,...(g.job.kind==='resend'?{jobId:saleId}:{}),attemptId,phoneNumberId:g.phoneNumberId,accountId:g.template.accountId,recipientHash:hash(g.waId),createdAt:FieldValue.serverTimestamp()});
  tx.update(g.ref,{state:'sending',sendingAt:FieldValue.serverTimestamp(),...(attachment?{pdfMediaId:attachment.mediaId,pdfSha256:attachment.sha256}:{})});
  return {ok:true,waId:g.waId,template:g.template,phoneNumberId:g.phoneNumberId,invoiceNo:g.model.invoiceNo} as const;
 });
}
export async function recordInvoicePreSendHold(db:Firestore,saleId:string,attemptId:string,reason:'line'|'template'|'pdf'|'upload'|'permission'|'automation'){
 if(!id(saleId)||!hex(attemptId)||!['line','template','pdf','upload','permission','automation'].includes(reason))return false;
 const ref=db.doc('whatsappInvoiceOutbox/'+saleId);
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();if(!j||j.state!=='claimed'||j.attemptId!==attemptId)return false;
  tx.update(ref,{state:'held',needsReview:true,holdReason:reason,heldAt:FieldValue.serverTimestamp()});return true;
 });
}
export async function recordInvoiceSendOutcome(db:Firestore,saleId:string,attemptId:string,result:{status:'sent';providerMessageId:string;recipientId:string}|{status:'uncertain'|'rejected'}){
 if(!id(saleId)||!hex(attemptId)||!['sent','uncertain','rejected'].includes(result.status)||
   (result.status==='sent'&&(!/^wamid\.[^\s/]{1,506}$/.test(result.providerMessageId)||!/^91[6-9]\d{9}$/.test(result.recipientId))))throw Error('Invalid delivery result.');
 const ref=db.doc('whatsappInvoiceOutbox/'+saleId);
 return db.runTransaction(async tx=>{
  const j=(await tx.get(ref)).data();
  if(!j||j.attemptId!==attemptId||j.state!=='sending')return false;
  if(result.status==='sent'){
   const attempt=(await tx.get(db.doc('whatsappInvoiceSendAttempts/'+attemptId))).data();
   if(!attempt||attempt.saleId!==j.saleId||(attempt.jobId??attempt.saleId)!==saleId||typeof attempt.phoneNumberId!=='string'||attempt.recipientHash!==hash(result.recipientId))return false;
   const link=db.doc('whatsappInvoiceProviderMessages/'+hash(attempt.phoneNumberId+':'+result.providerMessageId));
   const existing=await tx.get(link);if(existing.exists&&existing.data()?.attemptId!==attemptId)throw Error('Provider message identity conflict.');
   const chat=await prepareInvoiceChatLog(db,tx,j,attempt.phoneNumberId,result.recipientId,result.providerMessageId,'sent',Timestamp.now());
   if(!existing.exists)tx.create(link,{attemptId,createdAt:FieldValue.serverTimestamp()});
   chat();
  }
  tx.update(ref,{state:result.status,completedAttemptAt:FieldValue.serverTimestamp(),...(result.status==='sent'?{providerMessageId:result.providerMessageId}:{}),needsReview:result.status!=='sent'});
  return true;
 });
}
