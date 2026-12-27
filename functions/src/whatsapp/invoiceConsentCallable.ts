import {createHash} from 'node:crypto';
import {getFirestore,Timestamp,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {defineSecret} from 'firebase-functions/params';
import {callableCors} from '../config/cors.js';
import {configureInvoiceDelivery,invoiceDeliveryConfiguration} from './invoiceDeliveryConfig.js';
import {createGraphInvoiceProvider,listEligibleInvoiceTemplates} from './invoiceProvider.js';
import {recordInPersonInvoicePermission} from './invoiceInPersonPermission.js';
import {INVOICE_TEMPLATE,createInvoiceTemplateSubmissionProvider,invoiceTemplateSubmission} from './invoiceTemplateSubmission.js';
import {inspectPosInvoiceDelivery,queueSalesRegisterInvoice,queueSalesRegisterResend} from './invoiceOutboxRuntime.js';
import {reviewDeliveredInvoiceDate,saveDeliveredInvoiceDate} from '../sales/correctInvoice.js';
import {INVOICE_PERMISSION_SCOPE} from './invoiceConsentIntake.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com';
const TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN'),PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const roles=new Set(['super_admin','owner','manager','cashier','telecaller']);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
async function readStatus(db:Firestore,uid:string,customerId:unknown,now=Timestamp.now()){
 if(!id(uid)||!(customerId===null||id(customerId)))throw Error('Invalid invoice permission request.');
 return db.runTransaction(async tx=>{
  const [profile,config]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);const p=profile.data(),gate=config.data();
  if(p?.status!=='active'||!roles.has(p.role))throw Error('Invoice permission access denied.');
  if(gate?.enabled!==true||!id(gate.phoneNumberId))return {available:false,state:'disabled',revision:0};
  if(customerId===null)return {available:true,state:'unrecorded',revision:0};
  const [c,g]=await Promise.all([tx.get(db.doc('customers/'+customerId)),tx.get(db.doc('whatsappInvoicePermissions/'+customerId))]);const data=c.data(),grant=g.data(),number=mobile(data?.mobile);
  if(!number||data?.status!=='active'||data.mobileNormalized!==number||!data.name||/^(cash|walk[ -]?in( customer)?)$/i.test(String(data.name).trim()))return {available:false,state:'review',revision:0};
  const aliases=[number,'0'+number,'91'+number,'+91'+number,'+91 '+number,'+91-'+number,'91 '+number,'91-'+number];
  const matches=await Promise.all(['mobileNormalized','mobile','alternateMobile'].map(field=>tx.get(db.collection('customers').where(field,'in',aliases).limit(2))));
  if(matches.some(q=>q.docs.some(x=>x.id!==customerId)))return {available:false,state:'review',revision:0};
  const stop=await tx.get(db.doc('whatsappInvoiceStops/'+hash(gate.phoneNumberId+':91'+number)));
  if(stop.exists||grant?.state==='revoked')return {available:false,state:'opted_out',revision:Number(grant?.revision??0)};
  if(!grant)return {available:true,state:'unrecorded',revision:0};
  if(grant.scope!==INVOICE_PERMISSION_SCOPE||grant.state!=='granted'||grant.customerId!==customerId||grant.waId!=='91'+number||
   !Number.isSafeInteger(grant.revision)||!(grant.expiresAt instanceof Timestamp))return {available:false,state:'review',revision:0};
  return {available:true,state:grant.expiresAt.toMillis()>now.toMillis()?'recorded':'expired',revision:grant.revision,expiresAt:grant.expiresAt.toDate().toISOString()};
 },{readOnly:true});
}
const safeErrors=new Set(['Invalid Sales Register invoice request.','Sales Register invoice access denied.','Invalid invoice diagnostic request.','Invoice diagnostic access denied.','Invalid invoice configuration.','Review and confirm the invoice configuration.','WhatsApp line is unavailable.','Only active Owner or Super Admin can configure invoice delivery.','Choose a reviewed invoice template.','Invoice template review required.','Invoice template catalogue incomplete.','Invoice catalog incomplete.','Approved utility invoice template unavailable.','Invoice template components changed.','Invoice settings changed. Refresh and review.','A changed WhatsApp line requires separate review.','Invoice delivery is already paused.','Invalid invoice permission request.','Invoice permission access denied.','Record only an explicit customer agreement.','Request already used with different details.','Only your current completed in-person sale can record permission.','Invoice permission capture is disabled.','Verify the customer mobile identity.','Customer identity needs review.','Opt-out recorded; renewed permission requires separate review.','Existing permission needs review.','Permission changed. Refresh before recording.']);
/** Source-only callable, not registered. Staff can read summary of a selected
 * canonical customer and record a real yes for their own current completed
 * in-person invoice. Owner configuration uses only the existing Meta line. */
export const manageWhatsAppInvoiceDelivery=onCall({region:'asia-south1',serviceAccount:runtime,cors:callableCors,secrets:[TOKEN,PHONE]},async req=>{
 const uid=req.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in first.');
 const d=req.data;if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='action,input')throw new HttpsError('invalid-argument','Invalid invoice delivery request.');
 const db=getFirestore();
 try{
  if(d.action==='invoiceDeliveryStatus')return await inspectPosInvoiceDelivery(db,uid,d.input);
  if(d.action==='ownerReviewDeliveredInvoiceDate')return await reviewDeliveredInvoiceDate(db,uid,d.input,PHONE.value().trim(),TOKEN.value());
  if(d.action==='ownerSaveDeliveredInvoiceDate')return await saveDeliveredInvoiceDate(db,uid,d.input,PHONE.value().trim(),TOKEN.value());
  if(d.action==='queueSalesRegisterInvoice')return await queueSalesRegisterInvoice(db,uid,d.input);
  if(d.action==='queueSalesRegisterResend')return await queueSalesRegisterResend(db,uid,d.input);
  if(d.action==='permissionStatus'){
   if(!d.input||typeof d.input!=='object'||Object.keys(d.input).join(',')!=='customerId')throw Error('Invalid invoice permission request.');
   return await readStatus(db,uid,d.input.customerId);
  }
  if(d.action==='recordInPersonPermission')return await recordInPersonInvoicePermission(db,uid,d.input);
  if(d.action==='recordInPersonInvoiceOnce')return await recordInPersonInvoicePermission(db,uid,d.input,Timestamp.now(),true);
  if(d.action==='configuration'){
   if(d.input!==null)throw Error('Invalid invoice configuration.');return await invoiceDeliveryConfiguration(db,uid);
  }
  if(d.action==='listInvoiceTemplates'){
   if(d.input!==null)throw Error('Invalid invoice configuration.');await invoiceDeliveryConfiguration(db,uid);
   return {templates:await listEligibleInvoiceTemplates(TOKEN.value())};
  }
  if(d.action==='invoiceTemplateStatus'||d.action==='submitInvoiceTemplate'){
   if(d.action==='invoiceTemplateStatus'?d.input!==null:(!d.input||typeof d.input!=='object'||Array.isArray(d.input)||Object.keys(d.input).sort().join(',')!=='confirmed,expectedBody'||d.input.confirmed!==true||d.input.expectedBody!==INVOICE_TEMPLATE.body))throw new HttpsError('invalid-argument','Refresh and confirm the exact current invoice template first.');
   await invoiceDeliveryConfiguration(db,uid);
   return await invoiceTemplateSubmission(db,uid,d.action==='submitInvoiceTemplate',createInvoiceTemplateSubmissionProvider(TOKEN.value()));
  }
  if(d.action==='configure'){
   // Verify owner before accessing existing provider secrets.
   await invoiceDeliveryConfiguration(db,uid);
   return await configureInvoiceDelivery(db,uid,d.input,createGraphInvoiceProvider(TOKEN.value(),PHONE.value().trim()));
  }
  throw new HttpsError('invalid-argument','Invalid invoice delivery action.');
 }catch(e){
  if(e instanceof HttpsError)throw e;
  const msg=e instanceof Error?e.message:'';if(!safeErrors.has(msg))throw new HttpsError('internal','Invoice delivery could not complete this request. Customer billing is unchanged.');
  throw new HttpsError(msg.includes('access denied')||msg.startsWith('Only active Owner')?'permission-denied':'failed-precondition',msg);
 }
});
