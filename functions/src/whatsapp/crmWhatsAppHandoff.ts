import {createHash} from 'node:crypto';
import {getFirestore,Timestamp,type Firestore,type Transaction,type DocumentSnapshot,type DocumentData} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {grantKey,reusableGrantValid,reusableTemplate,REUSABLE_MARKETING_ENABLED,type Grant,type GrantReceipt,type Template} from './reusableBroadcastModel.js';
import {readPhysicalSuppression} from './exhibitionBroadcastPhysicalPaperReader.js';
import {reusablePriorDeliveryAllowed} from './reusableBroadcastQueue.js';
import type {Campaign,RecipientRecord} from './exhibitionBroadcastModel.js';
import {NEW_YEAR_OFFER_TEMPLATES} from './newYearOfferRecipientLock.js';
import {requiresNativePaymentSender} from './nativePaymentPreparation.js';
import {INVOICE_TEMPLATE_NAME} from './manualTemplateMedia.js';

export const CRM_TEMPLATE_RECEIPTS='whatsappCrmTemplateSendReceipts';
export const crmHash=(s:string)=>createHash('sha256').update(s).digest('hex');
const roles=new Set(['super_admin','owner','manager','marketing','telecaller','cashier']);
export const docId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
export const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export const phoneLine=(s:unknown):s is string=>typeof s==='string'&&/^\d{1,64}$/.test(s);
export const wamidValid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[^\s/]{1,506}$/.test(s);
export const primaryMobile=(s:unknown)=>typeof s==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(s.trim())?.[1]??'':'';
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const revision=(s:DocumentSnapshot)=>s.updateTime?crmHash(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const generic=(v:unknown)=>typeof v!=='string'||!v.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(v.trim());
const exact=(v:unknown,keys:string[])=>!!v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys.sort().join(',');
export type HandoffInput={leadId:string;expectedPrimaryMobile:string;expectedAssignedToUid:string};
export function parseHandoffInput(v:unknown):HandoffInput{
 if(!exact(v,['leadId','expectedPrimaryMobile','expectedAssignedToUid']))throw new HttpsError('invalid-argument','Select the exact CRM lead.');
 const x=v as Record<string,unknown>,mobile=primaryMobile(x.expectedPrimaryMobile);
 if(!docId(x.leadId)||!mobile||!(x.expectedAssignedToUid===''||docId(x.expectedAssignedToUid)))throw new HttpsError('invalid-argument','Select the exact CRM lead and primary mobile.');
 return {leadId:x.leadId,expectedPrimaryMobile:mobile,expectedAssignedToUid:x.expectedAssignedToUid as string};
}
export function crmStaticTemplate(catalog:unknown,selectedId:unknown):Template|null{
 const t=reusableTemplate(catalog,selectedId,'none');
 return t&&REUSABLE_MARKETING_ENABLED&&crmStaticDescriptor(t)?t:null;
}
export function crmStaticDescriptor(t:Template):boolean{
 return REUSABLE_MARKETING_ENABLED&&t.mapping==='none'&&t.button===null&&t.name!==INVOICE_TEMPLATE_NAME&&!NEW_YEAR_OFFER_TEMPLATES.some(n=>n===t.name)&&!requiresNativePaymentSender(t.name,null)&&!/\b(?:invoice|payment|otp|pin|password|pay now|review and pay)\b/i.test(t.body);
}
export const CRM_SAFE_REJECTION_CODES=[131042,131016,132000,132001,132012,132015,132016,131053,131005,131047];
export const crmFenceId=(line:string,waId:string)=>'recipient_'+crmHash(line+':'+crmHash(waId));
const stopCollections=['whatsappInvoiceStops','whatsappAdStops','whatsappOrderServiceStops','automationVisualWorkflowStops','whatsappLinearWorkflowStops','whatsappPrivateGraphPilotStops','whatsappGraphStops','whatsappLinearRehearsalStops'];
async function lookup(db:Firestore,tx:Transaction,n:string,collection:string){
 const q=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(field=>tx.get(db.collection(collection).where(field,'in',variants(n)).limit(2))));
 return new Map(q.flatMap(x=>x.docs).map(d=>[d.id,d as DocumentSnapshot]));
}
export type CrmIdentity={uid:string;role:string;actorName:string;lead:DocumentSnapshot;customer:DocumentSnapshot|null;mobile:string;waId:string;canonicalId:string;legacyId:string;conversation:DocumentSnapshot|null;legacy:boolean};
export async function readCrmHandoffIdentity(db:Firestore,tx:Transaction,uid:string,claim:string,line:string,input:HandoffInput):Promise<CrmIdentity|null>{
 if(!docId(uid)||!phoneLine(line)||!roles.has(claim))throw new HttpsError('permission-denied','CRM WhatsApp access unavailable.');
 const [profile,lead]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('leads/'+input.leadId))]);
 const p=profile.data(),l=lead.data();
 if(p?.status!=='active'||p.role!==claim)throw new HttpsError('permission-denied','CRM WhatsApp access changed.');
 if(!l||!['new','contacted','follow_up'].includes(l.stage)||typeof l.leadNo!=='string'||l.leadNo.startsWith('PS-')||String(l.assignedToUid??'')!==input.expectedAssignedToUid||claim==='telecaller'&&l.assignedToUid!==uid||primaryMobile(l.mobile)!==input.expectedPrimaryMobile||l.mobileNormalized!==undefined&&l.mobileNormalized!==''&&l.mobileNormalized!==input.expectedPrimaryMobile)return null;
 const mobile=input.expectedPrimaryMobile,waId='91'+mobile,canonicalId=crmHash(line+':'+waId),legacyId=crmHash(line+':'+mobile);
 const [leads,customers,canonical,legacy,workflowLink]=await Promise.all([
  lookup(db,tx,mobile,'leads'),lookup(db,tx,mobile,'customers'),tx.get(db.doc('whatsappConversations/'+canonicalId)),tx.get(db.doc('whatsappConversations/'+legacyId)),tx.get(db.doc('whatsappWorkflowLeadLinks/'+crmHash(mobile)))
 ]);
 if(leads.size!==1||!leads.has(lead.id)||customers.size>1||canonical.exists&&legacy.exists||workflowLink.exists&&workflowLink.get('leadId')!==lead.id)return null;
 const customer=[...customers.values()][0]??null,c=customer?.data();
 if(l.customerId&&l.customerId!==customer?.id||c&&(c.status!=='active'||primaryMobile(c.mobile)!==mobile||c.mobileNormalized!==mobile||generic(c.name)))return null;
 if(customer){const links=await tx.get(db.collection('leads').where('customerId','==',customer.id).limit(2));if(links.docs.some(d=>d.id!==lead.id))return null;}
 const conversation=canonical.exists?canonical:legacy.exists?legacy:null;
 if(!conversation){
  // A broken explicit chat link must not be mistaken for a first contact.
  if(l.whatsappConversationId||workflowLink.exists)return null;
 }else{
  const v=conversation.data()!,expected=conversation.id===canonicalId?waId:mobile;
  if(v.phoneNumberId!==line||v.waId!==expected||l.whatsappConversationId&&l.whatsappConversationId!==conversation.id)return null;
  let linked=l.whatsappConversationId===conversation.id||workflowLink.exists;
  // A new outgoing-only thread is linked only by a durable accepted CRM
  // receipt; never create a workflow link or change the lead stage.
  if(!linked&&hex(v.crmHandoffReceiptId)&&v.crmHandoffLeadId===lead.id){
   const receipt=await tx.get(db.doc(CRM_TEMPLATE_RECEIPTS+'/'+v.crmHandoffReceiptId));
   linked=receipt.get('state')==='accepted'&&receipt.get('leadId')===lead.id&&receipt.get('conversationId')===conversation.id&&receipt.get('customerId')===customer?.id&&wamidValid(receipt.get('wamid'));
  }
  if(!linked)return null;
  const links=await tx.get(db.collection('leads').where('whatsappConversationId','==',conversation.id).limit(2));
  if(links.docs.some(d=>d.id!==lead.id))return null;
 }
 return {uid,role:claim,actorName:String(p.displayName??p.name??'WELLWITH Staff').slice(0,150),lead,customer,mobile,waId,canonicalId,legacyId,conversation,legacy:conversation?.id===legacyId};
}

/** Webhook may record a status before the accepted inbox message exists.
 * Read only server-owned immutable matching WAMID events; verify the exact
 * deterministic webhook key, line, recipient and original timestamp. Never
 * treat an accepted/sent response as delivered. */
export async function exactCrmProviderStatus(db:Firestore,tx:Transaction,line:string,waId:string,wamid:string){
 if(!wamidValid(wamid))return null;
 const rows=await tx.get(db.collection('whatsappMessageStatusEvents').where('wamid','==',wamid).limit(101));
 if(rows.size>100)return null;
 const found:{status:string;statusAt:Timestamp;statusErrors:{code:number}[]}[]=[];
 for(const doc of rows.docs){const d=doc.data(),stamp=d.statusAt,received=d.receivedAt;
  if(d.phoneNumberId!==line||d.recipientId!==waId||d.wamid!==wamid||!['sent','delivered','read','failed'].includes(d.status)||!(stamp instanceof Timestamp)||!(received instanceof Timestamp)||stamp.nanoseconds!==0||stamp.toMillis()>received.toMillis()+60000||doc.id!==crmHash(line+':'+wamid+':'+d.status+':'+String(stamp.seconds)))continue;
  const errors=Array.isArray(d.errors)?d.errors.filter((e:any)=>Number.isSafeInteger(e?.code)).slice(0,3).map((e:any)=>({code:e.code})):[];
  found.push({status:d.status,statusAt:stamp,statusErrors:errors});
 }
 const priority=(status:string)=>status==='read'?4:status==='delivered'?3:status==='failed'?2:1;
 found.sort((a,b)=>priority(b.status)-priority(a.status)||b.statusAt.toMillis()-a.statusAt.toMillis());
 return found[0]??null;
}
export async function crmRecipientFenceAllowed(db:Firestore,tx:Transaction,line:string,identity:CrmIdentity){
 const guard=await tx.get(db.doc(CRM_TEMPLATE_RECEIPTS+'/'+crmFenceId(line,identity.waId)));
 if(!guard.exists)return true;
 const receiptId=guard.get('receiptId');
 if(!hex(receiptId)||guard.get('line')!==line||guard.get('recipientHash')!==crmHash(identity.waId))return false;
 const receipt=await tx.get(db.doc(CRM_TEMPLATE_RECEIPTS+'/'+receiptId));
 if(!receipt.exists||receipt.get('state')!==guard.get('state')||receipt.get('conversationId')!==identity.canonicalId||receipt.get('recipientHash')!==crmHash(identity.waId))return false;
 const state=guard.get('state');
 if(state==='preflight_rejected')return true;
 if(state==='rejected')return CRM_SAFE_REJECTION_CODES.includes(receipt.get('providerCode'));
 if(state!=='accepted'||!wamidValid(receipt.get('wamid'))||receipt.get('wamid')!==guard.get('wamid'))return false;
 const wamid=receipt.get('wamid') as string,msg=await tx.get(db.doc('whatsappConversations/'+identity.canonicalId+'/messages/'+crmHash(line+':'+wamid)));
 // Exact logged provider message only; merely accepted/sent is not delivered.
 if(msg.exists&&msg.get('phoneNumberId')===line&&msg.get('waId')===identity.waId&&msg.get('wamid')===wamid&&msg.get('direction')==='outbound'&&msg.get('crmHandoffReceiptId')===receiptId){
  if(['delivered','read'].includes(msg.get('status')))return true;
  if(msg.get('status')==='failed'&&Array.isArray(msg.get('statusErrors'))&&msg.get('statusErrors').length===1&&CRM_SAFE_REJECTION_CODES.includes(msg.get('statusErrors')[0]?.code))return true;
 }
 const status=await exactCrmProviderStatus(db,tx,line,identity.waId,wamid);
 return !!status&&(['delivered','read'].includes(status.status)||status.status==='failed'&&status.statusErrors.length===1&&CRM_SAFE_REJECTION_CODES.includes(status.statusErrors[0].code));
}
export type PermissionProof={allowed:true;grantDigest:string;scopeDigest:string;scopeReceiptId:string;proofDigest:string}|{allowed:false;reason:'permission_required'|'identity_review'|'opted_out'|'provider_hold'};
export async function readCrmTemplatePermission(db:Firestore,tx:Transaction,line:string,x:CrmIdentity,currentReceiptId?:string,skipOwnFence=false):Promise<PermissionProof>{
 const stops=await tx.getAll(...[x.canonicalId,x.legacyId].flatMap(cid=>stopCollections.map(c=>db.doc(c+'/'+cid))));
 if(stops.some(s=>s.exists))return {allowed:false,reason:'opted_out'};
 if(!REUSABLE_MARKETING_ENABLED||x.legacy||!x.customer||x.lead.get('customerId')!==x.customer.id||!hex(revision(x.customer)))return {allowed:false,reason:'permission_required'};
 const identity={customerId:x.customer.id,mobile:x.mobile,customerRevision:revision(x.customer),sourceHeld:false};
 const [grantDoc,suppression]=await Promise.all([tx.get(db.doc('whatsappReusableMarketingGrants/'+grantKey(line,x.customer.id,x.mobile))),readPhysicalSuppression(db,tx,identity,line)]);
 if(suppression.knownStop||suppression.currentOfferDecline||suppression.knownWithdrawal)return {allowed:false,reason:'opted_out'};
 if(!suppression.storedHistoryComplete)return {allowed:false,reason:'identity_review'};
 const grant=grantDoc.data() as Grant|undefined;
 if(!grant||!hex(grant.receiptId))return {allowed:false,reason:'permission_required'};
 const rec=await tx.get(db.doc('whatsappReusableMarketingScopeReceipts/'+grant.receiptId)),receipt=rec.data() as GrantReceipt|undefined;
 if(!reusableGrantValid(grant,receipt,identity,line))return {allowed:false,reason:'permission_required'};
 const guardAllowed=await reusablePriorDeliveryAllowed(db,tx,{id:currentReceiptId??crmHash('crm-handoff-review:'+x.uid+':'+x.lead.id),phoneNumberId:line} as Campaign,{recipientHash:crmHash(x.waId)} as RecipientRecord);
 if(!guardAllowed||!skipOwnFence&&!await crmRecipientFenceAllowed(db,tx,line,x))return {allowed:false,reason:'provider_hold'};
 return {allowed:true,grantDigest:grant.grantDigest,scopeDigest:grant.scopeDigest,scopeReceiptId:grant.receiptId,proofDigest:crmHash(JSON.stringify([x.lead.id,revision(x.lead),x.customer.id,revision(x.customer),x.conversation?.id??'',grant.grantDigest,suppression.currentProfileEvidenceDigest,stops.map(revision)]))};
}
const string=(v:unknown,max=200)=>typeof v==='string'?v.slice(0,max):'';
const iso=(v:any)=>v?.toDate?.()?.toISOString?.()??'';
function conversationProjection(doc:DocumentSnapshot){
 const d=doc.data()!;return {id:doc.id,waId:string(d.waId,20),phoneNumberId:string(d.phoneNumberId,64),displayPhoneNumber:string(d.displayPhoneNumber,40),customerName:string(d.customerName,150),lastMessagePreview:string(d.lastMessagePreview,180),lastMessageDirection:string(d.lastMessageDirection,20),lastMessageAt:iso(d.lastMessageAt),lastInboundAt:iso(d.lastInboundAt),unreadCount:Number.isSafeInteger(d.unreadCount)&&d.unreadCount>=0?d.unreadCount:0,assignedToUid:string(d.assignedToUid,150),assignedToName:string(d.assignedToName,150),archived:d.archived===true,status:string(d.status,20)||'open',tags:Array.isArray(d.tags)?d.tags.filter((t:unknown)=>typeof t==='string').slice(0,20).map((t:string)=>t.slice(0,40)):[]};
}
export async function resolveCrmWhatsAppHandoffCore(db:Firestore,uid:string,claim:string,line:string,input:unknown){
 const parsed=parseHandoffInput(input);
 return db.runTransaction(async tx=>{
  const x=await readCrmHandoffIdentity(db,tx,uid,claim,line,parsed);
  if(!x||x.legacy)return {state:'identity_review' as const,templateAllowed:false,chatAllowed:false};
  const permission=await readCrmTemplatePermission(db,tx,line,x);
  let chatAllowed=false;
  if(x.conversation&&(permission.allowed||permission.reason==='permission_required'||permission.reason==='provider_hold')){
   const recent=await tx.get(x.conversation.ref.collection('messages').orderBy('messageAt','desc').limit(100));
   const now=Date.now(),latest=recent.docs.find(m=>{
    const v=m.data(),stamp=v.messageAt;
    return v.direction==='inbound'&&v.phoneNumberId===line&&v.waId===x.waId&&wamidValid(v.wamid)&&crmHash(line+':'+v.wamid)===m.id&&typeof stamp?.toMillis==='function'&&stamp.toMillis()<=now&&now-stamp.toMillis()<24*60*60*1000;
   });
   const stopped=recent.docs.some(m=>{const v=m.data(),text=String(v.content?.text??'').trim().toLowerCase();return v.direction==='inbound'&&['stop','unsubscribe','stop offers','stop marketing','stop invoices'].includes(text);});
   chatAllowed=!!latest&&!stopped;
  }
  return {...(x.conversation?{state:'existing' as const,conversation:conversationProjection(x.conversation)}:{state:'no_chat' as const}),templateAllowed:permission.allowed,chatAllowed,...(!permission.allowed?{reason:permission.reason}:{})};
 },{readOnly:true});
}
/** Optional CRM-origin free-text guard. The ordinary Inbox sender remains
 * unchanged; this helper rechecks current lead ownership, canonical recipient
 * and exact active customer-service window immediately before its POST. */
export async function verifyCrmActiveText(db:Firestore,uid:string,claim:string,line:string,to:string,input:unknown){
 const current=await resolveCrmWhatsAppHandoffCore(db,uid,claim,line,input);
 if(current.state!=='existing'||!current.chatAllowed||!('conversation' in current)||!current.conversation||current.conversation.waId!==to)throw new HttpsError('failed-precondition','Current CRM chat or customer-service window could not be verified. No message was sent.');
}
const configuredPhone=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const resolveCrmWhatsAppHandoff=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[configuredPhone]},async request=>{
 if(!request.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return resolveCrmWhatsAppHandoffCore(getFirestore(),request.auth.uid,String(request.auth.token.role??''),configuredPhone.value().trim(),request.data);
});
