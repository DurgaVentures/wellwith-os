import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {INVOICE_PERMISSION_SCOPE,INVOICE_PERMISSION_TEXT} from './invoiceConsentIntake.js';
import {SINGLE_INVOICE_SCOPE,SINGLE_INVOICE_SOURCE} from './invoiceInPersonPermission.js';
import {STORE_COMMUNICATION_COLLECTION,whatsappServiceDeclined} from '../customerStore/communicationPreferenceModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
const generic=(v:unknown)=>typeof v!=='string'||!v.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(v.trim());
const day=86400000;
const blocked=(reason:string)=>({eligible:false,reason} as const);
/** Read-only permission decision. This is not a sender or an invoice validity
 * decision. The outbox must also verify authoritative invoice/settlement/template.
 * Re-run immediately before dispatch to honor STOP, expiry and changed identity.
 */
export async function permissionForInvoiceSale(db:Firestore,tx:Transaction,saleId:string,now:Timestamp){
 if(!id(saleId))return blocked('sale');
 const [s,gate]=await Promise.all([tx.get(db.doc('sales/'+saleId)),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);
 const sale=s.data(),config=gate.data(),issued=sale?.invoiceIssuedAt instanceof Timestamp?sale.invoiceIssuedAt:sale?.createdAt;
 if(!sale||sale.status!=='completed'||!['store','exhibition','online','b2b'].includes(sale.channel)||!id(sale.customerId)||
   typeof sale.invoiceNo!=='string'||!sale.invoiceNo.trim()||!(issued instanceof Timestamp)||issued.toMillis()>now.toMillis())return blocked('sale');
 if(config?.enabled!==true||!id(config.accountId)||!id(config.phoneNumberId)||!Number.isSafeInteger(config.version)||
    !(config.enabledAt instanceof Timestamp)||issued.toMillis()<config.enabledAt.toMillis())return blocked('disabled');
 const customerId=sale.customerId,ref=db.doc('whatsappInvoicePermissions/'+customerId);
 const [c,g]=await Promise.all([tx.get(db.doc('customers/'+customerId)),tx.get(ref)]);
 const customer=c.data(),grant=g.data(),n=mobile(customer?.mobile);
 if(!n||customer?.status!=='active'||customer.mobileNormalized!==n||generic(customer.name)||mobile(sale.customerMobile)!==n)return blocked('identity');
 const aliases=[n,'0'+n,'91'+n,'+91'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
 const matches=await Promise.all(['mobileNormalized','mobile','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',aliases).limit(2))));
 if(matches.some(q=>q.docs.some(d=>d.id!==customerId)))return blocked('identity');
 const waId='91'+n,conversationId=hash(config.phoneNumberId+':'+waId);
 if((await tx.get(db.doc('whatsappInvoiceStops/'+conversationId))).exists)return blocked('stop');
 // An authenticated account can decline future invoice messages. A positive
 // store preference never creates or upgrades a verified WhatsApp grant.
 const appPreference=await tx.get(db.doc(STORE_COMMUNICATION_COLLECTION+'/'+customerId));
 if(whatsappServiceDeclined(appPreference.data(),customerId,n))return blocked('stop');
 // The explicit checkout-only proof is scoped to this invoice, not the
 // customer. STOP and revocation override it, just like ongoing permission.
 const single=await tx.get(db.doc('whatsappInvoiceSalePermissions/'+saleId));
 if(single.exists){
  const p=single.data()!;
  if(grant?.state==='revoked'||grant?.revokedAt!=null)return blocked('stop');
  if(p.scope!==SINGLE_INVOICE_SCOPE||p.source!==SINGLE_INVOICE_SOURCE||p.state!=='granted'||p.revokedAt!=null||
    p.saleId!==saleId||p.customerId!==customerId||p.waId!==waId||p.conversationId!==conversationId||p.actor!==sale.createdBy||
    !['store','exhibition'].includes(sale.channel)||p.revision!==1||p.attestationVersion!==1||p.activationVersion!==config.version||
    !hex(p.evidenceId)||!(p.verifiedAt instanceof Timestamp)||!(p.recordedAt instanceof Timestamp)||!(p.expiresAt instanceof Timestamp)||
    p.verifiedAt.toMillis()<issued.toMillis()||p.verifiedAt.toMillis()>p.recordedAt.toMillis()||p.recordedAt.toMillis()>now.toMillis()||
    p.expiresAt.toMillis()!==issued.toMillis()+day||p.expiresAt.toMillis()<=now.toMillis()||
    !single.createTime?.isEqual(single.updateTime!))return blocked('proof');
  const evidence=await tx.get(db.doc('whatsappInvoicePermissionReceipts/'+p.evidenceId)),e=evidence.data();
  if(!e||e.scope!==SINGLE_INVOICE_SCOPE||e.source!==SINGLE_INVOICE_SOURCE||e.attested!==true||e.saleId!==saleId||
    e.customerId!==customerId||e.waId!==waId||e.conversationId!==conversationId||e.actor!==p.actor||e.revision!==1||
    e.activationVersion!==config.version||e.attestationVersion!==1||!(e.verifiedAt instanceof Timestamp)||!e.verifiedAt.isEqual(p.verifiedAt)||
    !(e.expiresAt instanceof Timestamp)||!e.expiresAt.isEqual(p.expiresAt)||!evidence.createTime?.isEqual(evidence.updateTime!)||
    !evidence.createTime.isEqual(single.updateTime!))return blocked('proof');
  return {eligible:true,customerId,waId,revision:1,permissionVersion:single.updateTime!} as const;
 }
 if(!grant||grant.scope!==INVOICE_PERMISSION_SCOPE||grant.state!=='granted'||grant.revokedAt!=null||grant.customerId!==customerId||grant.waId!==waId||
    !Number.isSafeInteger(grant.revision)||grant.revision<1||!(grant.verifiedAt instanceof Timestamp)||!(grant.recordedAt instanceof Timestamp)||!(grant.expiresAt instanceof Timestamp)||
    grant.verifiedAt.toMillis()>grant.recordedAt.toMillis()||grant.recordedAt.toMillis()>now.toMillis()||grant.expiresAt.toMillis()!==grant.verifiedAt.toMillis()+90*day||
    grant.expiresAt.toMillis()<=now.toMillis())return blocked('permission');
 const history=await tx.get(ref.collection('history').doc(String(grant.revision)));
 if(!history.exists||!history.createTime?.isEqual(history.updateTime!)||!history.createTime.isEqual(g.updateTime!)||history.data()?.waId!==waId||history.data()?.state!=='granted')return blocked('proof');
 if(grant.source==='staff-in-person'){
  if(!hex(grant.evidenceId)||!id(grant.saleId)||grant.conversationId!==conversationId||grant.activationVersion!==config.version||
    grant.attestationVersion!==1)return blocked('proof');
  const [proof,attestationSale]=await Promise.all([tx.get(db.doc('whatsappInvoicePermissionReceipts/'+grant.evidenceId)),tx.get(db.doc('sales/'+grant.saleId))]);
  const p=proof.data(),as=attestationSale.data();
  if(!p||p.attested!==true||p.source!=='staff-in-person'||p.scope!==INVOICE_PERMISSION_SCOPE||p.actor!==grant.actor||
    p.saleId!==grant.saleId||p.customerId!==customerId||p.revision!==grant.revision||
    !(p.verifiedAt instanceof Timestamp)||!p.verifiedAt.isEqual(grant.verifiedAt)||
    !proof.createTime?.isEqual(proof.updateTime!)||!proof.createTime.isEqual(g.updateTime!)||
    !as||as.customerId!==customerId||as.createdBy!==grant.actor||mobile(as.customerMobile)!==n||
    !['store','exhibition'].includes(as.channel)||as.status!=='completed')return blocked('proof');
  // Permit the first invoice after staff records the customer's actual yes for
  // that sale, not arbitrary past sales. All later bills must follow an existing grant.
  if(grant.recordedAt.toMillis()>issued.toMillis()&&(grant.saleId!==saleId||grant.verifiedAt.toMillis()<issued.toMillis()||
    grant.verifiedAt.toMillis()-issued.toMillis()>day))return blocked('not-prospective');
 }else if(grant.source==='staff-chat-attestation'){
  if(!hex(grant.evidenceId)||!id(grant.saleId)||!id(grant.actor)||grant.conversationId!==conversationId||
    grant.activationVersion!==config.version||grant.attestationVersion!==1||
    !['super_admin','owner','manager','telecaller'].includes(grant.actorRole)||!['in_person','phone_call'].includes(grant.verbalMethod))return blocked('proof');
  const [proof,attestationSale]=await Promise.all([tx.get(db.doc('whatsappInvoicePermissionReceipts/'+grant.evidenceId)),tx.get(db.doc('sales/'+grant.saleId))]);
  const p=proof.data(),as=attestationSale.data();
  if(!p||p.attested!==true||p.source!=='staff-chat-attestation'||p.scope!==INVOICE_PERMISSION_SCOPE||
    p.actor!==grant.actor||p.actorRole!==grant.actorRole||p.verbalMethod!==grant.verbalMethod||
    p.waId!==waId||p.conversationId!==conversationId||p.saleId!==grant.saleId||p.customerId!==customerId||
    p.revision!==grant.revision||p.attestationVersion!==1||p.activationVersion!==config.version||
    !(p.verifiedAt instanceof Timestamp)||!p.verifiedAt.isEqual(grant.verifiedAt)||
    !proof.createTime?.isEqual(proof.updateTime!)||!proof.createTime.isEqual(g.updateTime!)||
    !as||as.customerId!==customerId||mobile(as.customerMobile)!==n||!['store','exhibition'].includes(as.channel)||as.status!=='completed')return blocked('proof');
  if(grant.actorRole==='telecaller'){
   const a=grant.assignment,b=p.assignment;
   if(!a||!b||!id(a.authorizedByUid)||!['super_admin','owner','manager'].includes(a.authorizedByRole)||
      a.authorizedByUid!==b.authorizedByUid||a.authorizedByRole!==b.authorizedByRole||
      !(a.assignedAt instanceof Timestamp)||!(b.assignedAt instanceof Timestamp)||!a.assignedAt.isEqual(b.assignedAt)||
      a.assignedAt.toMillis()>grant.verifiedAt.toMillis())return blocked('proof');
  }else if(grant.assignment!==null||p.assignment!==null)return blocked('proof');
  // Only the explicitly selected first bill may predate consent, within 24h.
  // All future invoices are subject to the ordinary prospective gate.
  if(grant.recordedAt.toMillis()>issued.toMillis()&&(grant.saleId!==saleId||grant.verifiedAt.toMillis()<issued.toMillis()||
     grant.verifiedAt.toMillis()-issued.toMillis()>day))return blocked('not-prospective');
 }else if(grant.source==='signed-webhook'){
  if(!hex(grant.messageId)||grant.recordedAt.toMillis()>issued.toMillis())return blocked('not-prospective');
  const [receipt,message]=await Promise.all([tx.get(db.doc('whatsappInvoiceIntake/'+grant.messageId)),tx.get(db.doc('whatsappConversations/'+conversationId+'/messages/'+grant.messageId))]);
  const r=receipt.data(),m=message.data();
  if(!r||r.kind!=='request'||r.scope!==INVOICE_PERMISSION_SCOPE||r.customerId!==customerId||r.source!=='signed-webhook'||
    r.activationVersion!==config.version||r.conversationId!==conversationId||r.messageId!==grant.messageId||
    !receipt.createTime?.isEqual(receipt.updateTime!)||!receipt.createTime.isEqual(message.createTime!)||
    !m||m.waId!==waId||m.phoneNumberId!==config.phoneNumberId||typeof m.wamid!=='string'||
    hash(config.phoneNumberId+':'+m.wamid)!==grant.messageId||m.direction!=='inbound'||m.status!=='received'||m.type!=='text'||
    m.content?.type!=='text'||m.content?.text!==INVOICE_PERMISSION_TEXT||!(m.messageAt instanceof Timestamp)||!m.messageAt.isEqual(grant.verifiedAt)||
    !message.createTime?.isEqual(message.updateTime!)||!(grant.evidenceVersion instanceof Timestamp)||!grant.evidenceVersion.isEqual(message.updateTime!))return blocked('proof');
 }else return blocked('proof');
 return {eligible:true,customerId,waId,revision:grant.revision,permissionVersion:g.updateTime!} as const;
}
