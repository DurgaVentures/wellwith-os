import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {prepareInvoiceChatLog} from './invoiceChatLog.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
/** Call only inside the existing verified signed webhook transaction, with
 * signed account/phone metadata. Optional opaque callback resolves a lost
 * acceptance response only when the attempt, line, recipient and WAMID agree.
 * Known provider WAMID works even if no opaque callback is returned. */
export async function captureInvoiceProviderStatus(db:Firestore,tx:Transaction,accountId:unknown,phoneNumberId:string,status:Record<string,unknown>,now=Timestamp.now()){
 const wamid=status.id,recipient=status.recipient_id,state=status.status,opaque=status.biz_opaque_callback_data;
 if(typeof wamid!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(wamid)||typeof recipient!=='string'||!/^91[6-9]\d{9}$/.test(recipient)||
    !['sent','delivered','read','failed'].includes(String(state))||typeof status.timestamp!=='string'||!/^\d{10}$/.test(status.timestamp))return false;
 const at=Timestamp.fromMillis(Number(status.timestamp)*1000);
 if(at.toMillis()>now.toMillis()+300000)return false;
 const link=db.doc('whatsappInvoiceProviderMessages/'+hash(phoneNumberId+':'+wamid));
 const mapped=await tx.get(link);
 let attemptId=mapped.data()?.attemptId;
 if(opaque!==undefined&&opaque!==null&&opaque!==''){
  if(typeof opaque!=='string'||!/^ww-invoice:[a-f0-9]{64}$/.test(opaque))return false;
  const candidate=opaque.slice('ww-invoice:'.length);
  if(attemptId&&attemptId!==candidate)return false;attemptId=candidate;
 }
 if(!hex(attemptId))return false;
 const attemptSnap=await tx.get(db.doc('whatsappInvoiceSendAttempts/'+attemptId)),attempt=attemptSnap.data();
 if(!attempt||attempt.attemptId!==attemptId||attempt.phoneNumberId!==phoneNumberId||attempt.accountId!==accountId||
   attempt.recipientHash!==hash(recipient)||!id(attempt.saleId)||!attemptSnap.createTime||at.toMillis()<attemptSnap.createTime.toMillis()-300000)return false;
 const jobId=attempt.jobId??attempt.saleId;
 if(!id(jobId))return false;
 const ref=db.doc('whatsappInvoiceOutbox/'+jobId),job=(await tx.get(ref)).data();
 if(!job||job.attemptId!==attemptId||job.saleId!==attempt.saleId||
    !(job.kind==='original'&&jobId===attempt.saleId||job.kind==='resend'&&job.jobId===jobId&&/^resend_[a-f0-9]{64}$/.test(jobId))||(job.providerMessageId&&job.providerMessageId!==wamid)||
   !['sending','sent','uncertain','rejected','delivered','read','failed'].includes(job.state))return false;
 if(job.state==='read'||(job.state==='delivered'&&state!=='read')||(job.state==='failed'&&!['delivered','read'].includes(String(state)))||job.state===state)return false;
 const chat=await prepareInvoiceChatLog(db,tx,job,phoneNumberId,recipient,wamid,String(state),at);
 if(!mapped.exists)tx.create(link,{attemptId,createdAt:FieldValue.serverTimestamp()});
 chat();
 tx.update(ref,{state,providerMessageId:wamid,providerStatusAt:at,providerStatusUpdatedAt:FieldValue.serverTimestamp(),needsReview:state==='failed'});
 return true;
}
