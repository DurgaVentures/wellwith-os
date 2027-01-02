import {randomUUID} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readReusableApprovedTemplate} from './reusableBroadcastProvider.js';
import type {Template} from './reusableBroadcastModel.js';
import {CRM_TEMPLATE_RECEIPTS,crmHash,crmFenceId,crmRecipientFenceAllowed,crmStaticDescriptor,exactCrmProviderStatus,hex,phoneLine,wamidValid,parseHandoffInput,readCrmHandoffIdentity,readCrmTemplatePermission,type HandoffInput,type CrmIdentity,type PermissionProof} from './crmWhatsAppHandoff.js';
type SendInput=HandoffInput&{action:'crmHandoff';templateId:string;name:string;language:string;requestId:string;expectedTemplateDigest:string};
type ReceiptState='claimed'|'preflight_rejected'|'rejected'|'uncertain'|'accepted';
type Receipt={state:ReceiptState;fingerprint:string;uid:string;role:string;leadId:string;customerId:string;conversationId:string;line:string;recipientHash:string;templateId:string;templateName:string;language:string;templateDigest:string;proofDigest:string;leaseToken:string;actorName:string;logged:boolean;wamid?:string;providerCode?:number};
type Outcome={kind:'accepted';wamid:string}|{kind:'rejected';code?:number}|{kind:'uncertain'}|{kind:'preflight_rejected'};
type Provider={catalogue:()=>Promise<Template>;post:(to:string,t:Template)=>Promise<Outcome>};
const fail=(message:string):never=>{throw new HttpsError('failed-precondition',message);};
const uncertain=():never=>{throw new HttpsError('unavailable','WhatsApp submission is not confirmed. Check delivery; do not resend.');};
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
export function parseCrmTemplateSend(v:unknown):SendInput{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).sort().join(',')!=='action,expectedAssignedToUid,expectedPrimaryMobile,expectedTemplateDigest,language,leadId,name,requestId,templateId')throw new HttpsError('invalid-argument','Select the exact CRM lead and approved template.');
 const d=v as Record<string,unknown>,lead=parseHandoffInput({leadId:d.leadId,expectedPrimaryMobile:d.expectedPrimaryMobile,expectedAssignedToUid:d.expectedAssignedToUid});
 if(d.action!=='crmHandoff'||typeof d.templateId!=='string'||!/^\d{1,64}$/.test(d.templateId)||typeof d.name!=='string'||!/^[a-z0-9_]{1,128}$/.test(d.name)||typeof d.language!=='string'||! /^[a-zA-Z0-9_-]{1,20}$/.test(d.language)||!uuid(d.requestId)||!hex(d.expectedTemplateDigest))throw new HttpsError('invalid-argument','Select the exact CRM lead and approved template.');
 return {...lead,action:'crmHandoff',templateId:d.templateId,name:d.name,language:d.language,requestId:d.requestId.toLowerCase(),expectedTemplateDigest:d.expectedTemplateDigest};
}
const refFor=(db:Firestore,id:string)=>db.doc(CRM_TEMPLATE_RECEIPTS+'/'+id);
const leaseRef=(db:Firestore,line:string)=>db.doc('whatsappBroadcastWorkerLeases/'+crmHash(line));
function receiptReply(row:Receipt,replayed:boolean){
 if(row.state==='accepted'&&wamidValid(row.wamid))return {sent:true,wamid:row.wamid,conversationId:row.conversationId,logged:row.logged===true,replayed,...(row.logged?{}:{warning:'WhatsApp accepted the template, but the inbox or CRM history could not be confirmed. Do not resend.'})};
 if(row.state==='preflight_rejected'||row.state==='rejected')return fail('This template attempt was not accepted. Refresh eligibility before another explicit send.');
 return uncertain();
}
function exactTemplate(t:Template,input:SendInput){
 if(!crmStaticDescriptor(t)||t.id!==input.templateId||t.name!==input.name||t.language!==input.language||!hex(t.digest)||t.digest!==input.expectedTemplateDigest)fail('The selected approved marketing template is not eligible. No message was sent.');
}
const fp=(uid:string,line:string,input:SendInput)=>crmHash(JSON.stringify(['crm-template-send-v1',uid,line,input]));
async function readIdentity(db:Firestore,tx:Transaction,uid:string,role:string,line:string,input:SendInput){
 const x=await readCrmHandoffIdentity(db,tx,uid,role,line,input);if(!x)fail('CRM lead identity or assignment changed. Refresh before sending.');return x!;
}
function matchesReceipt(row:Receipt|undefined,uid:string,line:string,input:SendInput,x:CrmIdentity){
 if(!row||row.fingerprint!==fp(uid,line,input)||row.uid!==uid||row.leadId!==x.lead.id||row.line!==line||row.conversationId!==x.canonicalId||row.recipientHash!==crmHash(x.waId))throw new HttpsError('already-exists','This request belongs to a different template or recipient.');
 return row;
}
async function readExisting(db:Firestore,uid:string,role:string,line:string,input:SendInput,id:string){
 return db.runTransaction(async tx=>{
  const x=await readIdentity(db,tx,uid,role,line,input),old=await tx.get(refFor(db,id));
  return old.exists?matchesReceipt(old.data() as Receipt,uid,line,input,x):null;
 },{readOnly:true});
}
async function claim(db:Firestore,uid:string,role:string,line:string,input:SendInput,id:string,t:Template,token:string){
 return db.runTransaction(async tx=>{
  const x=await readIdentity(db,tx,uid,role,line,input),receipt=refFor(db,id),fence=refFor(db,crmFenceId(line,x.waId)),lease=leaseRef(db,line);
  const [old,work]=await Promise.all([tx.get(receipt),tx.get(lease)]);
  if(old.exists)return {prior:matchesReceipt(old.data() as Receipt,uid,line,input,x)};
  if(work.exists&&(!Number.isFinite(work.get('until'))||Number(work.get('until'))>Date.now()))fail('WhatsApp sender is busy. No message was sent.');
  const permission=await readCrmTemplatePermission(db,tx,line,x,id);
  if(!permission.allowed)fail('Current WhatsApp permission or delivery eligibility is unavailable. No message was sent.');
  if(!x.customer||x.legacy)fail('Verified canonical customer required. No message was sent.');
  const row:Receipt={state:'claimed',fingerprint:fp(uid,line,input),uid,role,leadId:x.lead.id,customerId:x.customer!.id,conversationId:x.canonicalId,line,recipientHash:crmHash(x.waId),templateId:t.id,templateName:t.name,language:t.language,templateDigest:t.digest,proofDigest:(permission as Extract<PermissionProof,{allowed:true}>).proofDigest,leaseToken:token,actorName:x.actorName,logged:false};
  tx.create(receipt,{...row,createdAt:FieldValue.serverTimestamp()});
  tx.set(fence,{state:'claimed',receiptId:id,line,recipientHash:row.recipientHash,updatedAt:FieldValue.serverTimestamp()});
  // Existing broadcast worker lease; no fake campaign or campaign receipt.
  tx.set(lease,{token,until:Date.now()+150000,crmReceiptId:id,uid});
  return {row,x};
 });
}
async function beforePost(db:Firestore,uid:string,role:string,line:string,input:SendInput,id:string,row:Receipt,t:Template){
 return db.runTransaction(async tx=>{
  const x=await readIdentity(db,tx,uid,role,line,input);
  const [receipt,fence,lease]=await Promise.all([tx.get(refFor(db,id)),tx.get(refFor(db,crmFenceId(line,x.waId))),tx.get(leaseRef(db,line))]);
  if(receipt.get('state')!=='claimed'||receipt.get('fingerprint')!==row.fingerprint||receipt.get('leaseToken')!==row.leaseToken||receipt.get('templateDigest')!==t.digest||fence.get('state')!=='claimed'||fence.get('receiptId')!==id||lease.get('token')!==row.leaseToken||lease.get('crmReceiptId')!==id||Number(lease.get('until'))<Date.now()+35000)return false;
  const permission=await readCrmTemplatePermission(db,tx,line,x,id,true);
  return permission.allowed&&permission.proofDigest===row.proofDigest&&x.customer?.id===row.customerId&&x.canonicalId===row.conversationId&&crmHash(x.waId)===row.recipientHash;
 },{readOnly:true});
}
async function persistOutcome(db:Firestore,id:string,row:Receipt,outcome:Outcome){
 const receipt=refFor(db,id),fence=refFor(db,'recipient_'+crmHash(row.line+':'+row.recipientHash));
 await db.runTransaction(async tx=>{
  const [r,g]=await Promise.all([tx.get(receipt),tx.get(fence)]);
  if(r.get('state')!=='claimed'||r.get('leaseToken')!==row.leaseToken||g.get('state')!=='claimed'||g.get('receiptId')!==id)throw Error('CRM attempt changed');
  const update={state:outcome.kind,updatedAt:FieldValue.serverTimestamp(),...(outcome.kind==='accepted'?{wamid:outcome.wamid,acceptedAt:Timestamp.now()}:outcome.kind==='rejected'&&Number.isSafeInteger(outcome.code)?{providerCode:outcome.code}:{})};
  tx.update(receipt,update);tx.update(fence,update);
 });
}
async function releaseLease(db:Firestore,line:string,id:string,token:string){
 try{await db.runTransaction(async tx=>{const ref=leaseRef(db,line),d=await tx.get(ref);if(d.get('token')===token&&d.get('crmReceiptId')===id)tx.delete(ref);});}catch{/* short lease expires; never delete another worker */}
}
async function logAccepted(db:Firestore,id:string,row:Receipt,x:CrmIdentity,t:Template,wamid:string){
 const receipt=refFor(db,id),conv=db.doc('whatsappConversations/'+row.conversationId),message=conv.collection('messages').doc(crmHash(row.line+':'+wamid)),communication=db.doc('leads/'+row.leadId+'/communications/'+id);
 return db.runTransaction(async tx=>{
  const [r,c,m,lead,history,providerStatus]=await Promise.all([tx.get(receipt),tx.get(conv),tx.get(message),tx.get(x.lead.ref),tx.get(communication),exactCrmProviderStatus(db,tx,row.line,x.waId,wamid)]);
  if(r.get('state')!=='accepted'||r.get('wamid')!==wamid||r.get('fingerprint')!==row.fingerprint)throw Error('Accepted receipt unavailable');
  if(r.get('logged')===true)return true;
  if(c.exists&&(c.get('phoneNumberId')!==row.line||c.get('waId')!==x.waId))throw Error('Conversation identity changed');
  if(m.exists&&(m.get('wamid')!==wamid||m.get('crmHandoffReceiptId')!==id))throw Error('Message identity changed');
  const accepted=r.get('acceptedAt'),now=accepted instanceof Timestamp?accepted:Timestamp.now();
  if(!m.exists)tx.create(message,{wamid,direction:'outbound',type:'template',content:{type:'template',name:t.name,language:t.language,text:t.body,templateSnapshot:{templateId:t.id,header:'',body:t.body,footer:'',buttonLabels:[]}},status:providerStatus?.status??'sent',...(providerStatus?{statusAt:providerStatus.statusAt,...(providerStatus.statusErrors.length?{statusErrors:providerStatus.statusErrors}:{})}:{}),phoneNumberId:row.line,waId:x.waId,senderUid:row.uid,senderName:row.actorName,crmHandoffReceiptId:id,messageAt:now,createdAt:FieldValue.serverTimestamp()});
  // Do not overwrite a newer inbound message or a prior assignment.
  const last=c.get('lastMessageAt') as Timestamp|undefined;
  const latest=!last||typeof last.toMillis!=='function'||last.toMillis()<=now.toMillis();
  const binding=!c.exists?{crmHandoffReceiptId:id,crmHandoffLeadId:row.leadId,customerName:String(x.customer?.get('name')??'').slice(0,150)}:{};
  tx.set(conv,{phoneNumberId:row.line,waId:x.waId,unreadCount:c.get('unreadCount')??0,updatedAt:FieldValue.serverTimestamp(),...binding,...(latest?{lastMessageAt:now,lastMessagePreview:t.body.slice(0,180),lastMessageDirection:'outbound'}:{})},{merge:true});
  // A changed or removed lead must not acquire an incorrect historical link.
  const sameLead=lead.exists&&lead.get('customerId')===row.customerId&&lead.get('mobile')===x.lead.get('mobile')&&lead.get('assignedToUid')===x.lead.get('assignedToUid');
  if(sameLead&&!history.exists)tx.create(communication,{channel:'whatsapp',eventType:'template_submitted',message:'Template submitted to WhatsApp: '+t.name,providerMessageId:wamid,crmHandoffReceiptId:id,createdBy:row.uid,createdByName:row.actorName,createdAt:FieldValue.serverTimestamp()});
  const complete=sameLead&&(!history.exists||history.get('crmHandoffReceiptId')===id&&history.get('providerMessageId')===wamid);
  if(complete)tx.update(receipt,{logged:true,loggedAt:FieldValue.serverTimestamp()});
  return complete;
 });
}
/** Testable core. Provider is injected; production wrapper uses only configured
 * line/account and the existing approved marketing catalogue. */
export async function sendCrmWhatsAppTemplateCore(db:Firestore,uid:string,role:string,line:string,raw:unknown,provider:Provider){
 if(!phoneLine(line))fail('WhatsApp service not configured.');
 const input=parseCrmTemplateSend(raw),id=crmHash('crm-template-receipt-v1:'+uid+':'+input.requestId),old=await readExisting(db,uid,role,line,input,id);
 if(old)return receiptReply(old,true);
 const t=await provider.catalogue().catch(()=>fail('Could not verify the approved marketing template. No message was sent.'));exactTemplate(t,input);
 const token=randomUUID(),reserved=await claim(db,uid,role,line,input,id,t,token);
 if('prior' in reserved&&reserved.prior)return receiptReply(reserved.prior,true);
 if(!('row' in reserved)||!reserved.row||!reserved.x)throw Error('Claim unavailable');
 const {row,x}=reserved;
 try{
  let ready=false;
  try{const fresh=await provider.catalogue();exactTemplate(fresh,input);ready=fresh.digest===t.digest&&await beforePost(db,uid,role,line,input,id,row,fresh);}catch{/* no POST attempted */}
  if(!ready){await persistOutcome(db,id,row,{kind:'preflight_rejected'});return fail('WhatsApp eligibility changed before sending. No message was sent.');}
  let outcome:Outcome;try{outcome=await provider.post(x.waId,t);}catch{outcome={kind:'uncertain'};}
  if(outcome.kind==='accepted'&&!wamidValid(outcome.wamid))outcome={kind:'uncertain'};
  // Persist exact external result BEFORE attempting local conversation/history.
  try{await persistOutcome(db,id,row,outcome);}catch{
   if(outcome.kind==='accepted')return {...receiptReply({...row,state:'accepted',wamid:outcome.wamid},false),logged:false};
   return uncertain(); // Claim/fence remains held even if recording fails.
  }
  if(outcome.kind!=='accepted'){if(outcome.kind==='rejected')return fail('WhatsApp did not accept this template. Refresh eligibility before another send.');return uncertain();}
  let logged=false;try{logged=await logAccepted(db,id,row,x,t,outcome.wamid);}catch{/* accepted receipt is definitive */}
  return receiptReply({...row,state:'accepted',wamid:outcome.wamid,logged},false);
 }finally{await releaseLease(db,line,id,token);}
}
async function boundedJson(response:Response){const reader=response.body?.getReader();if(!reader)throw Error('No provider response');let size=0;const chunks:Uint8Array[]=[];try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536)throw Error('Provider response exceeded bound');chunks.push(value);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}finally{await reader.cancel().catch(()=>{});}}
export async function sendCrmWhatsAppTemplate(db:Firestore,uid:string,role:string,line:string,token:string,raw:unknown,fetcher=fetch){
 const input=parseCrmTemplateSend(raw);
 if(!token||!phoneLine(line))fail('WhatsApp service not configured.');
 return sendCrmWhatsAppTemplateCore(db,uid,role,line,input,{
  catalogue:()=>readReusableApprovedTemplate(token,input.templateId,'none',fetcher),
  post:async(to,t)=>{
   try{
    const response=await fetcher('https://graph.facebook.com/v27.0/'+line+'/messages',{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000),body:JSON.stringify({messaging_product:'whatsapp',recipient_type:'individual',to,type:'template',template:{name:t.name,language:{code:t.language}}})});
    const result=await boundedJson(response);
    if(!response.ok){const code=Number.isSafeInteger(result?.error?.code)?result.error.code:undefined;return response.status>=400&&response.status<500?{kind:'rejected',code}:{kind:'uncertain'};}
    const wamid=result?.messages?.length===1?result.messages[0]?.id:null;
    return result?.contacts?.length===1&&result.contacts[0]?.wa_id===to&&wamidValid(wamid)?{kind:'accepted',wamid}:{kind:'uncertain'};
   }catch{return {kind:'uncertain'};}
  }
 });
}
