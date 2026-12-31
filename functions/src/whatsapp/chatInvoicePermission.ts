import {createHash} from 'node:crypto';
import {guardChatAssignmentAgainstLinkedLead} from './crmChatAssignment.js';
import {FieldValue,Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {INVOICE_PERMISSION_SCOPE} from './invoiceConsentIntake.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
const leadership=new Set(['super_admin','owner','manager']);
const day=86400000;
export const CHAT_PERMISSION_SOURCE='staff-chat-attestation';
type Context={conversationId:string;waId:string;customerId:string;saleId:string;phoneNumberId:string;templateId:string;templateLanguage:string};
type Attestation={requestId:unknown;priorRevision:unknown;attested:unknown;method:unknown};
const blocked=(reason:string)=>({canRecord:false,reason} as const);
function fail(reason:string):never{throw new HttpsError(reason==='access'?'permission-denied':'failed-precondition',
 ({
 'access':'Only an owner, manager or manager-assigned telecaller can record customer permission.',
 'identity':'The chat, invoice and verified customer must match.',
 'sale':'Choose a current completed and paid original invoice.',
 'disabled':'Invoice permission capture is unavailable.',
 'stop':'The customer opted out. Renewal requires separate review.',
 'review':'Existing permission needs review.',
 'changed':'Permission changed. Check the invoice again.',
 'request':'Confirm actual customer agreement and choose how it was obtained.'
 } as Record<string,string>)[reason]??'Invoice permission could not be recorded.');}
/** Conversation assignment remains usable by all existing WhatsApp staff.
 * Only a current active manager assigning an active telecaller produces a
 * server-only authority marker; self-assignment and reassignments cannot grant it.
 * This transaction intentionally does not change any existing role permissions. */
export async function assignInvoicePermissionScope(db:Firestore,uid:string,conversationId:string,assigneeUid:string){
 const ref=db.doc('whatsappConversations/'+conversationId);
 return db.runTransaction(async tx=>{
  const [actorSnap,assigneeSnap,conversationSnap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('users/'+assigneeUid)),tx.get(ref)]);
  const actor=actorSnap.data(),assignee=assigneeSnap.data(),c=conversationSnap.data();
  if(actor?.status!=='active'||!['super_admin','owner','manager','marketing','telecaller'].includes(actor.role))throw new HttpsError('permission-denied','WhatsApp assignment access denied.');
  if(assignee?.status!=='active'||!['super_admin','owner','manager','marketing','telecaller'].includes(assignee.role))throw new HttpsError('invalid-argument','Choose an active WhatsApp staff member.');
  await guardChatAssignmentAgainstLinkedLead(db,tx,conversationId,c,assigneeUid);
  const stamp=FieldValue.serverTimestamp();
  tx.set(ref,{assignedToUid:assigneeUid,assignedToName:String(assignee.displayName??assignee.name??'WELLWITH Staff'),assignedAt:stamp},{merge:true});
  if(leadership.has(actor.role)&&assignee.role==='telecaller'&&c&&hex(conversationId)&&typeof c.phoneNumberId==='string'&&typeof c.waId==='string'&&hash(c.phoneNumberId+':'+c.waId)===conversationId){
   // Client rules default deny this collection. The exact shared timestamp ties
   // the marker to this assignment, not a later self-assignment to the same UID.
   tx.set(db.doc('whatsappInvoicePermissionAssignments/'+conversationId),{conversationId,assigneeUid,authorizedByUid:uid,authorizedByRole:actor.role,assignedAt:stamp});
  }
  return {assigned:true};
 });
}
async function inspect(db:Firestore,tx:Transaction,uid:string,c:Context,now:Timestamp){
 if(!id(uid)||!hex(c.conversationId)||!/^91[6-9]\d{9}$/.test(c.waId)||!id(c.customerId)||!id(c.saleId)||!id(c.phoneNumberId)||hash(c.phoneNumberId+':'+c.waId)!==c.conversationId)return blocked('identity');
 const permission=db.doc('whatsappInvoicePermissions/'+c.customerId);
 const [user,conv,assignment,saleSnap,customerSnap,priorSnap,intakeSnap,deliverySnap,stop]=await Promise.all([
  tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappConversations/'+c.conversationId)),tx.get(db.doc('whatsappInvoicePermissionAssignments/'+c.conversationId)),
  tx.get(db.doc('sales/'+c.saleId)),tx.get(db.doc('customers/'+c.customerId)),tx.get(permission),tx.get(db.doc('whatsappInvoiceConfig/intake')),
  tx.get(db.doc('whatsappInvoiceConfig/delivery')),tx.get(db.doc('whatsappInvoiceStops/'+c.conversationId))]);
 const actor=user.data(),chat=conv.data(),auth=assignment.data(),sale=saleSnap.data(),customer=customerSnap.data(),prior=priorSnap.data(),config=intakeSnap.data(),delivery=deliverySnap.data();
 if(actor?.status!=='active'||!['owner','super_admin','manager','telecaller'].includes(actor.role))return blocked('access');
 const role=String(actor.role);
 if(!chat||chat.phoneNumberId!==c.phoneNumberId||chat.waId!==c.waId)return blocked('identity');
 if(role==='telecaller'&&(chat.assignedToUid!==uid||auth?.conversationId!==c.conversationId||auth.assigneeUid!==uid||
   !leadership.has(auth.authorizedByRole)||!id(auth.authorizedByUid)||!(auth.assignedAt instanceof Timestamp)||!(chat.assignedAt instanceof Timestamp)||!auth.assignedAt.isEqual(chat.assignedAt)))return blocked('access');
 if(config?.enabled!==true||delivery?.enabled!==true||config.phoneNumberId!==c.phoneNumberId||delivery.phoneNumberId!==c.phoneNumberId||
   !id(config.accountId)||config.accountId!==delivery.accountId||delivery.templateName!=='wellwith_invoice_document'||delivery.templateId!==c.templateId||delivery.templateLanguage!==c.templateLanguage||
   !Number.isSafeInteger(config.version)||config.version<1||!(config.enabledAt instanceof Timestamp)||!(delivery.enabledAt instanceof Timestamp))return blocked('disabled');
 const issue=sale?.invoiceIssuedAt;
 if(!sale||sale.customerId!==c.customerId||sale.status!=='completed'||sale.paymentStatus!=='paid'||sale.paidAmount!==sale.total||sale.balanceDue!==0||!(sale.total>0)||sale.cancelledAt||sale.lastEditHistoryId||
   !['store','exhibition'].includes(sale.channel)||typeof sale.invoiceNo!=='string'||!sale.invoiceNo.trim()||!(issue instanceof Timestamp)||
   !(sale.createdAt instanceof Timestamp)||!issue.isEqual(sale.createdAt)||issue.toMillis()>now.toMillis()||now.toMillis()-issue.toMillis()>day||
   issue.toMillis()<config.enabledAt.toMillis()||issue.toMillis()<delivery.enabledAt.toMillis())return blocked('sale');
 const number=mobile(customer?.mobile);
 if(!number||customer?.status!=='active'||customer.mobileNormalized!==number||typeof customer.name!=='string'||!customer.name.trim()||
   /^(cash|walk[ -]?in( customer)?)$/i.test(customer.name.trim())||mobile(sale.customerMobile)!==number||'91'+number!==c.waId)return blocked('identity');
 const aliases=[number,'0'+number,'91'+number,'+91'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
 const others=await Promise.all(['mobileNormalized','mobile','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',aliases).limit(2))));
 if(others.some(q=>q.docs.some(d=>d.id!==c.customerId)))return blocked('identity');
 const numbered=await tx.get(db.collection('sales').where('invoiceNo','==',sale.invoiceNo).limit(2));
 if(numbered.size!==1||numbered.docs[0].id!==c.saleId)return blocked('sale');
 if(stop.exists||prior?.state==='revoked')return blocked('stop');
 if(prior&&(!Number.isSafeInteger(prior.revision)||prior.revision<1||prior.scope!==INVOICE_PERMISSION_SCOPE||prior.customerId!==c.customerId||prior.waId!==c.waId||prior.state!=='granted'||!(prior.expiresAt instanceof Timestamp)))return blocked('review');
 return {canRecord:true,role,permission,prior,config,assignment:role==='telecaller'?{authorizedByUid:auth!.authorizedByUid,authorizedByRole:auth!.authorizedByRole,assignedAt:auth!.assignedAt}:null,revision:Number(prior?.revision??0),alreadyGranted:prior?.expiresAt instanceof Timestamp&&prior.expiresAt.toMillis()>now.toMillis()} as const;
}
export async function chatInvoicePermissionStatus(db:Firestore,uid:string,c:Context,now=Timestamp.now()){
 return db.runTransaction(async tx=>{
  const r=await inspect(db,tx,uid,c,now);
  if(!r.canRecord)return r;
  if(r.alreadyGranted)return blocked('review');
  return {canRecord:true,revision:r.revision} as const;
 },{readOnly:true});
}
export async function recordChatInvoicePermission(db:Firestore,uid:string,c:Context,a:Attestation,now=Timestamp.now()){
 if(!id(uid)||!uuid(a.requestId)||a.attested!==true||!Number.isSafeInteger(a.priorRevision)||Number(a.priorRevision)<0||!['in_person','phone_call'].includes(String(a.method)))fail('request');
 const method=String(a.method),priorRevision=Number(a.priorRevision),receipt=db.doc('whatsappInvoicePermissionReceipts/'+hash(uid+':'+String(a.requestId).toLowerCase()));
 const fingerprint=hash(JSON.stringify({source:CHAT_PERMISSION_SOURCE,...c,method,priorRevision,attested:true}));
 return db.runTransaction(async tx=>{
  const r=await inspect(db,tx,uid,c,now);
  if(!r.canRecord)fail(r.reason);
  const priorReceipt=await tx.get(receipt);
  if(priorReceipt.exists){const p=priorReceipt.data();if(p?.fingerprint!==fingerprint||p.actor!==uid||p.source!==CHAT_PERMISSION_SOURCE)fail('changed');return {recorded:true,revision:p.revision,replayed:true};}
  if(r.revision!==priorRevision)fail('changed');
  if(r.alreadyGranted)fail('changed');
  const revision=priorRevision+1,stamp=FieldValue.serverTimestamp();
  const proof={source:CHAT_PERMISSION_SOURCE,scope:INVOICE_PERMISSION_SCOPE,customerId:c.customerId,waId:c.waId,conversationId:c.conversationId,saleId:c.saleId,actor:uid,actorRole:r.role,verbalMethod:method,attestationVersion:1,activationVersion:r.config.version,assignment:r.assignment,revision,verifiedAt:now};
  const grant={...proof,recordedAt:stamp,state:'granted',expiresAt:Timestamp.fromMillis(now.toMillis()+90*day),evidenceId:receipt.id};
  tx.create(receipt,{...proof,fingerprint,attested:true,createdAt:stamp});
  tx.create(r.permission.collection('history').doc(String(revision)),grant);
  tx.set(r.permission,grant);
  // Unlike POS consent, this new source never auto-queues the currently selected
  // invoice. The staff member reviews and explicitly sends it. Future eligible
  // completed bills can use the recorded grant for its 90-day validity.
  return {recorded:true,revision,replayed:false};
 });
}
