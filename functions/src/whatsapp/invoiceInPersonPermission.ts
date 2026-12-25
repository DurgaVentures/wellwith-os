import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {INVOICE_PERMISSION_SCOPE} from './invoiceConsentIntake.js';

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
const generic=(v:unknown)=>typeof v!=='string'||!v.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(v.trim());
const roles=new Set(['super_admin','owner','manager','cashier','telecaller']);
const day=86400000;
export const SINGLE_INVOICE_SCOPE='invoice-single';
export const SINGLE_INVOICE_SOURCE='staff-in-person-single';
function fail(m:string):never{throw Error(m);}

/** Staff records an actual prior customer yes for invoice-only delivery, not blanket
 * permission or inference from a purchase. No browser endpoint/sender is registered.
 * Only the existing active creator of a current in-person completed sale can attest.
 * Prior STOP/revocation is never silently cleared; an explicit reviewed renewal is separate.
 */
export async function recordInPersonInvoicePermission(db:Firestore,uid:string,input:unknown,now=Timestamp.now(),singleInvoice=false){
 if(!id(uid)||!input||typeof input!=='object'||Array.isArray(input))fail('Invalid invoice permission request.');
 const d=input as Record<string,unknown>;
 if(Object.keys(d).sort().join(',')!=='attested,priorRevision,requestId,saleId'||d.attested!==true||!id(d.saleId)||!uuid(d.requestId)||!Number.isSafeInteger(d.priorRevision)||Number(d.priorRevision)<0)fail('Record only an explicit customer agreement.');
 const saleId=d.saleId,requestId=d.requestId.toLowerCase(),priorRevision=Number(d.priorRevision);
 const receipt=db.doc('whatsappInvoicePermissionReceipts/'+hash(uid+':'+requestId));
 const fingerprint=hash(JSON.stringify({saleId,priorRevision,attested:true,...(singleInvoice?{scope:SINGLE_INVOICE_SCOPE}:{})}));
 return db.runTransaction(async tx=>{
  const [staff,saleSnap,oldReceipt,configSnap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('sales/'+saleId)),tx.get(receipt),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);
  const actor=staff.data(),sale=saleSnap.data(),config=configSnap.data();
  if(actor?.status!=='active'||!roles.has(actor.role))fail('Invoice permission access denied.');
  if(oldReceipt.exists){const old=oldReceipt.data()!;
   if(old.fingerprint!==fingerprint||old.actor!==uid)fail('Request already used with different details.');
   return {recorded:true,revision:Number(old.revision),replayed:true};
  }
  // Never let an operator attest for old imports or a different cashier's customer.
  const at=sale?.invoiceIssuedAt instanceof Timestamp?sale.invoiceIssuedAt:sale?.createdAt;
  if(!sale||sale.createdBy!==uid||sale.status!=='completed'||!['store','exhibition'].includes(sale.channel)||
   typeof sale.invoiceNo!=='string'||!sale.invoiceNo.trim()||!id(sale.customerId)||!(at instanceof Timestamp)||
   at.toMillis()>now.toMillis()||now.toMillis()-at.toMillis()>day)fail('Only your current completed in-person sale can record permission.');
  // Trusted server-only line gate must be configured and enabled separately.
  if(config?.enabled!==true||!id(config.accountId)||!id(config.phoneNumberId)||!Number.isSafeInteger(config.version)||config.version<1||
   !(config.enabledAt instanceof Timestamp)||at.toMillis()<config.enabledAt.toMillis())fail('Invoice permission capture is disabled.');
  const customerId=sale.customerId,ref=db.doc('whatsappInvoicePermissions/'+customerId);
  const [customerSnap,priorSnap]=await Promise.all([tx.get(db.doc('customers/'+customerId)),tx.get(ref)]);
  const customer=customerSnap.data(),prior=priorSnap.data(),number=mobile(customer?.mobile);
  if(!number||customer?.status!=='active'||customer.mobileNormalized!==number||generic(customer.name)||mobile(sale.customerMobile)!==number)fail('Verify the customer mobile identity.');
  const aliases=[number,'0'+number,'91'+number,'+91'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
  const matches=await Promise.all(['mobileNormalized','mobile','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',aliases).limit(2))));
  if(matches.some(q=>q.docs.some(doc=>doc.id!==customerId)))fail('Customer identity needs review.');
  const waId='91'+number,conversationId=hash(config.phoneNumberId+':'+waId),stop=await tx.get(db.doc('whatsappInvoiceStops/'+conversationId));
  if(stop.exists||prior?.state==='revoked'||prior?.revokedAt!=null)fail('Opt-out recorded; renewed permission requires separate review.');
  if(prior&&(!Number.isSafeInteger(prior.revision)||prior.scope!==INVOICE_PERMISSION_SCOPE||prior.customerId!==customerId||prior.waId!==waId||prior.state!=='granted'||!(prior.expiresAt instanceof Timestamp)))fail('Existing permission needs review.');
  if(singleInvoice){
   // This grant belongs to this exact completed, paid original only. It never
   // updates a customer-wide permission or extends a prior grant.
   if(!(sale.invoiceIssuedAt instanceof Timestamp)||!(sale.createdAt instanceof Timestamp)||!sale.invoiceIssuedAt.isEqual(sale.createdAt)||
      sale.paymentStatus!=='paid'||sale.paidAmount!==sale.total||sale.balanceDue!==0||!(sale.total>0)||sale.cancelledAt||sale.lastEditHistoryId)
      fail('Only your current completed in-person sale can record permission.');
   const one=db.doc('whatsappInvoiceSalePermissions/'+saleId);
   const existing=await tx.get(one);
   if(existing.exists){
    const p=existing.data();
    if(p?.scope!==SINGLE_INVOICE_SCOPE||p.source!==SINGLE_INVOICE_SOURCE||p.actor!==uid||p.customerId!==customerId||p.waId!==waId||
       p.saleId!==saleId||p.activationVersion!==config.version||!(p.expiresAt instanceof Timestamp)||p.expiresAt.toMillis()<=now.toMillis())fail('Existing permission needs review.');
    return {recorded:true,revision:1,replayed:true,alreadyGranted:true};
   }
   const queued=await tx.get(db.doc('whatsappInvoiceOutbox/'+saleId));
   // An existing original remains locked to its existing permission version.
   // Do not change its proof or reserve another delivery.
   if(queued.exists)return {recorded:true,revision:Number(prior?.revision??1),replayed:false,alreadyGranted:true};
   const proof={scope:SINGLE_INVOICE_SCOPE,source:SINGLE_INVOICE_SOURCE,customerId,waId,conversationId,saleId,revision:1,actor:uid,
     activationVersion:config.version,attestationVersion:1,verifiedAt:now,expiresAt:Timestamp.fromMillis(at.toMillis()+day)};
   tx.create(receipt,{...proof,fingerprint,attested:true,createdAt:FieldValue.serverTimestamp()});
   tx.create(one,{...proof,state:'granted',evidenceId:receipt.id,recordedAt:FieldValue.serverTimestamp()});
   return {recorded:true,revision:1,replayed:false};
  }
  if((prior?.revision??0)!==priorRevision)fail('Permission changed. Refresh before recording.');
  if(prior?.expiresAt instanceof Timestamp&&prior.expiresAt.toMillis()>now.toMillis())return {recorded:true,revision:priorRevision,replayed:false,alreadyGranted:true};
  const revision=priorRevision+1,base={scope:INVOICE_PERMISSION_SCOPE,customerId,revision,actor:uid,
    recordedAt:FieldValue.serverTimestamp(),state:'granted',source:'staff-in-person',waId,conversationId,saleId,
    attestationVersion:1,activationVersion:config.version,verifiedAt:now,expiresAt:Timestamp.fromMillis(now.toMillis()+90*day),evidenceId:receipt.id};
  tx.create(receipt,{fingerprint,actor:uid,saleId,customerId,revision,source:'staff-in-person',attested:true,
    scope:INVOICE_PERMISSION_SCOPE,verifiedAt:now,createdAt:FieldValue.serverTimestamp()});
  tx.create(ref.collection('history').doc(String(revision)),base);
  tx.set(ref,base);
  return {recorded:true,revision,replayed:false};
 });
}
