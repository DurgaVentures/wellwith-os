import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
/** Read only until returned write closure is called. Records the exact body
 * and document indicator, not a new public PDF link, full invoice or media ID. */
export async function prepareInvoiceChatLog(db:Firestore,tx:Transaction,job:DocumentData,phoneNumberId:string,recipient:string,wamid:string,state:string,statusAt:Timestamp){
 if(!/^91[6-9]\d{9}$/.test(recipient)||!/^wamid\.[^\s/]{1,506}$/.test(wamid)||typeof job.saleId!=='string'||
    typeof job.templateBody!=='string'||typeof job.invoiceNo!=='string'||!(job.sendingAt instanceof Timestamp))return ()=>{};
 const conversation=db.doc('whatsappConversations/'+hash(phoneNumberId+':'+recipient));
 const message=conversation.collection('messages').doc(hash(phoneNumberId+':'+wamid));
 const [c,m]=await Promise.all([tx.get(conversation),tx.get(message)]);
 const previous=c.data()?.lastMessageAt as Timestamp|undefined;
 const text=job.templateBody.replace('{{1}}',job.invoiceNo)+'\n[Invoice PDF attached]';
 const old=m.data(),jobId=job.jobId??job.saleId;
 // Preserve another feature's original message if provider ID unexpectedly overlaps.
 if(m.exists&&old?.invoiceOutboxId!==jobId)return ()=>{};
 return ()=>{
  if(m.exists)tx.update(message,{status:state,statusAt,updatedAt:FieldValue.serverTimestamp()});
  else tx.create(message,{wamid,direction:'outbound',type:'template',content:{type:'template',name:job.templateName,language:job.templateLanguage,text,documentName:'WELLWITH-'+job.invoiceNo.replace(/[^A-Za-z0-9_.-]/g,'-')+'.pdf'},invoiceOutboxId:jobId,status:state,statusAt,phoneNumberId,waId:recipient,messageAt:job.sendingAt,createdAt:FieldValue.serverTimestamp()});
  // Late status receipts must not pull an old invoice to the bottom of chat.
  if(!m.exists)tx.set(conversation,{phoneNumberId,waId:recipient,unreadCount:c.data()?.unreadCount??0,updatedAt:FieldValue.serverTimestamp(),
   ...(!previous||job.sendingAt.toMillis()>=previous.toMillis()?{lastMessageAt:job.sendingAt,lastMessagePreview:text.slice(0,180),lastMessageDirection:'outbound'}:{})},{merge:true});
 };
}
