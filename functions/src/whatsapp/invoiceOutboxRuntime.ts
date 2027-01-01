import {readBusinessRoute} from './businessAutomationRoute.js';
import {readAutomationControl,automationEventAllowed,automationTimestampMs} from './conversationAutomationControl.js';
import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentData} from 'firebase-admin/firestore';
import {permissionForInvoiceSale} from './invoicePermissionForSale.js';
import {invoicePrintModel} from './invoicePrintModel.js';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const day=86400000;
const resendId=(v:unknown):v is string=>typeof v==='string'&&/^resend_[a-f0-9]{64}$/.test(v);
const successful=(v:unknown)=>['sent','delivered','read'].includes(String(v));
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v);
const posMobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
type RegisterInvoiceRequest={actor:string;invoiceNo:string;customerId:string;mobile:string};
const prefixes:Record<string,string>={store:'INV-',online:'ONL-',exhibition:'EX-',b2b:'B2B-'};
function numbered(s:DocumentData,seller:DocumentData){
 if(!Object.hasOwn(prefixes,s.channel)||s.channel!==s.transactionChannel||(s.channel==='exhibition'&&!id(s.exhibitionId))||
    !Number.isSafeInteger(s.invoiceSequenceNumber)||s.invoiceSequenceNumber<1||typeof s.invoiceIssueDate!=='string')return false;
 const [year,month]=s.invoiceIssueDate.split('-').map(Number),start=month>=4?year:year-1,fy=start+'-'+String(start+1).slice(-2);
 const configured=seller[s.channel+'InvoicePrefix']??prefixes[s.channel];
 const prefix=s.channel==='b2b'&&typeof configured==='string'&&configured.toLowerCase()==='b2b-'?'B2B-':configured;
 return typeof prefix==='string'&&/^[a-zA-Z0-9_-]{1,12}$/.test(prefix)&&s.invoiceSequenceId===s.channel+'_'+fy.replace('-','_')&&
  s.invoiceNo===prefix+fy+'/'+String(s.invoiceSequenceNumber).padStart(6,'0');
}
const methods=['Cash','UPI','Card','Bank transfer'];
function settled(s:DocumentData){
 if(s.paymentStatus!=='paid'||s.paidAmount!==s.total||s.balanceDue!==0||s.subtotal!==s.total||!(s.total>0)||s.dueDate!=='')return false;
 if(s.paymentMode!=='Split')return s.paymentBreakdown==null&&(s.source==='customer_store_order'||methods.includes(s.paymentMode));
 const parts=s.paymentBreakdown;
 return Array.isArray(parts)&&parts.length>=2&&parts.every(p=>methods.includes(p?.method)&&Number.isFinite(p.amount)&&p.amount>0&&Math.abs(p.amount*100-Math.round(p.amount*100))<0.00001)&&parts.reduce((sum,p)=>sum+Math.round(p.amount*100),0)===Math.round(s.total*100);
}
async function onlineAccepted(db:Firestore,tx:Transaction,saleId:string,s:DocumentData){
 if(s.source!=='customer_store_order')return !saleId.startsWith('online_')&&s.sourceOrderId==null&&s.sourcePaymentId==null;
 if(s.channel!=='online'||!id(s.sourceOrderId)||saleId!=='online_'+s.sourceOrderId||!id(s.sourcePaymentId))return false;
 const o=(await tx.get(db.doc('customerStoreOrders/'+s.sourceOrderId))).data(),p=o?.payment;
 return o?.status==='accepted'&&o.saleId===saleId&&o.invoiceNo===s.invoiceNo&&o.customerId===s.customerId&&o.total===s.total&&o.acceptedAt instanceof Timestamp&&o.acceptedAt.isEqual(s.invoiceIssuedAt)&&p?.status==='captured'&&p.provider==='razorpay'&&id(p.orderId)&&p.paymentId===s.sourcePaymentId&&p.verifiedAt instanceof Timestamp&&p.verifiedAt.toMillis()<=o.acceptedAt.toMillis()&&String(p.method??'UPI').toUpperCase()===s.paymentMode;
}
const no=(reason:string)=>({queued:false,reason} as const);
/** Unregistered, disabled-by-default automatic invoice staging. No external
 * requests, sender, payment action, historical scan, or production writes in tests.
 * Called only by verified sale-created event or staff evidence for that exact sale.
 */
export async function enqueueOriginalInvoice(db:Firestore,saleId:string,now=Timestamp.now(),expected?:{waId:string;customerId:string;templateId:string;templateName:string;templateLanguage:string;preview?:boolean;reviewVersion?:string},inspectOnly=false,register?:RegisterInvoiceRequest,automaticEventAtMs?:number){
 if(!id(saleId))return no('sale');
 const manualReview=!!expected&&(expected.preview===true||/^[a-f0-9]{64}$/.test(expected.reviewVersion??''));
 return db.runTransaction(async tx=>{
  const [delivery,line,saleSnap,settings,existing]=await Promise.all([
   tx.get(db.doc('whatsappInvoiceConfig/delivery')),tx.get(db.doc('whatsappInvoiceConfig/intake')),
   tx.get(db.doc('sales/'+saleId)),tx.get(db.doc('businessSettings/invoice')),tx.get(db.doc('whatsappInvoiceOutbox/'+saleId))
  ]);
  const gate=delivery.data(),account=line.data(),sale=saleSnap.data(),seller=settings.data();
  // Replacement invoices must only be sent through an explicit staff action.
  // Covers both sale-created and later permission-receipt triggers.
  if(sale?.channelCorrectionId&&!expected&&!inspectOnly&&!register)return no('manual-replacement-only');
  // Exact register action: authorize against current server-side staff and
  // the actual invoice snapshot, in the same transaction as the reservation.
  if(register){
   const p=(await tx.get(db.doc('users/'+register.actor))).data();
   if(p?.status!=='active'||!['owner','super_admin','manager','cashier'].includes(p.role)||
     (p.role==='cashier'&&sale?.createdBy!==register.actor))throw Error('Sales Register invoice access denied.');
   if(!sale||!['store','exhibition'].includes(sale.channel)||sale.invoiceNo!==register.invoiceNo||
      sale.customerId!==register.customerId||posMobile(sale.customerMobile)!==register.mobile)return no('invoice-changed');
   if(existing.exists){
    const job=existing.data();
    if(job?.kind!=='original'||job.saleId!==saleId||job.invoiceNo!==sale.invoiceNo||job.customerId!==register.customerId)return no('job-review');
    const states=['ready_for_delivery','claimed','sending','sent','delivered','read','held','rejected','uncertain','failed'];
    if(job.latestResendJobId!==undefined){
     if(!resendId(job.latestResendJobId))return no('job-review');
     const latest=(await tx.get(db.doc('whatsappInvoiceOutbox/'+job.latestResendJobId))).data();
     if(latest?.kind!=='resend'||latest.jobId!==job.latestResendJobId||latest.saleId!==saleId||latest.customerId!==register.customerId||latest.invoiceNo!==sale.invoiceNo)return no('job-review');
     return {queued:false,reason:'already-recorded',state:states.includes(latest.state)?String(latest.state):'review',resend:true} as const;
    }
    return {queued:false,reason:'already-recorded',state:states.includes(job.state)?String(job.state):'review'} as const;
   }
  }
  if(gate?.enabled!==true||!Number.isSafeInteger(gate.version)||gate.version<1||!(gate.enabledAt instanceof Timestamp)||
   !id(gate.phoneNumberId)||!id(gate.accountId)||gate.phoneNumberId!==account?.phoneNumberId||gate.accountId!==account?.accountId||
   !id(gate.templateId)||typeof gate.templateName!=='string'||!/^[a-z0-9_]{1,150}$/.test(gate.templateName)||
   typeof gate.templateLanguage!=='string'||!/^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(gate.templateLanguage)||
   typeof gate.templateBody!=='string'||!/^[^{}]+\{\{1\}\}[^{}]+$/.test(gate.templateBody))return no('delivery-disabled');
  if(expected&&(!['store','exhibition'].includes(sale?.channel)||sale?.customerId!==expected.customerId||gate.templateId!==expected.templateId||gate.templateName!==expected.templateName||gate.templateLanguage!==expected.templateLanguage||gate.phoneNumberId!==account?.phoneNumberId))return no('recipient-or-template');
  if(existing.exists)return {queued:false,reason:'already-recorded'} as const;
  if(!sale||!seller)return no(manualReview?'not-final':'sale-review');
  const reviewReason=sale.status!=='completed'||sale.cancelledAt?'not-final':
   sale.lastEditHistoryId?'edited-invoice':
   !(sale.invoiceIssuedAt instanceof Timestamp)||!(sale.createdAt instanceof Timestamp)||
   !sale.invoiceIssuedAt.isEqual(sale.createdAt)||sale.invoiceIssuedAt.toMillis()>now.toMillis()?'issue-timestamp':
   sale.invoiceIssuedAt.toMillis()<gate.enabledAt.toMillis()||now.toMillis()-sale.invoiceIssuedAt.toMillis()>day?'outside-delivery-window':
   !saleSnap.updateTime?'sale-version':'';
  if(reviewReason)return no(manualReview||inspectOnly||register?reviewReason:'sale-review');
  // Store/Exhibition may intentionally bill paid goods even when stock is
  // pending. An invoice describes the issued sale, not a fulfilment or dispatch
  // confirmation. Permit those current original POS invoices only; settlement,
  // identity, exact tax/seller snapshot, consent, STOP, version and original
  // reservation still apply. Other channels retain their previous stock gate.
  if(!manualReview&&sale.stockFulfilmentStatus==='shortage_pending'&&!['store','exhibition'].includes(sale.channel))return no(inspectOnly?'stock-pending':'sale-review');
  if(!manualReview&&!saleSnap.createTime?.isEqual(saleSnap.updateTime!))return no(inspectOnly||register?'sale-updated':'sale-review');
  // Seller as at issue must be knowable: refuse if current config changed after the issue.
  if(!settings.updateTime||settings.updateTime.toMillis()>sale.invoiceIssuedAt.toMillis()||!numbered(sale,seller))return no('issue-review');
  if(!settled(sale)||!await onlineAccepted(db,tx,saleId,sale))return no('settlement-review');
  const same=await tx.get(db.collection('sales').where('invoiceNo','==',sale.invoiceNo).limit(2));
  if(same.size!==1||same.docs[0].id!==saleId)return no('duplicate-invoice-number');
  const permission=await permissionForInvoiceSale(db,tx,saleId,now);
  if(!permission.eligible)return no(permission.reason);
  if(expected&&(permission.waId!==expected.waId||permission.customerId!==expected.customerId))return no('recipient-or-template');
  const businessRoute=!manualReview&&!register&&!expected?await readBusinessRoute(db,tx,'invoice',{accountId:gate.accountId,phoneNumberId:gate.phoneNumberId},automaticEventAtMs??automationTimestampMs(saleSnap.createTime)??0,String(sale.channel)):null;
  if(businessRoute&&!businessRoute.allowed)return no('workflow-held');
  if(!manualReview&&!register&&!automationEventAllowed(await readAutomationControl(db,tx,hash(gate.phoneNumberId+':'+permission.waId)),automationTimestampMs(saleSnap.createTime)))return no('conversation-automation-paused');
  // Freeze only seller fields needed for PDF reconstruction, never a live settings pointer.
  const sellerSnapshot=Object.fromEntries(['legalName','gstin','address','phone','stateCode','invoiceFooter'].map(k=>[k,seller[k]??'']));
  let modelDigest:string;
  try {modelDigest=hash(JSON.stringify(invoicePrintModel(sale,sellerSnapshot)));}catch{return no('projection-review');}
  const lock=db.doc('whatsappInvoiceOriginals/'+hash(sale.invoiceNo));
  if((await tx.get(lock)).exists)return no('original-reserved');
  if(manualReview){
   const time=(v:Timestamp)=>[v.seconds,v.nanoseconds];
   const reviewVersion=hash(JSON.stringify([saleId,time(saleSnap.updateTime!),time(settings.updateTime!),gate.version,
     gate.templateId,gate.templateName,gate.templateLanguage,gate.templateBody,permission.customerId,permission.waId,
     permission.revision,time(permission.permissionVersion),modelDigest]));
   if(expected?.preview===true)return {queued:false,reason:'review-ready',reviewVersion,invoiceNo:sale.invoiceNo,
     stockPending:sale.stockFulfilmentStatus==='shortage_pending'} as const;
   if(expected?.reviewVersion!==reviewVersion)return no('review-stale');
  }
  if(inspectOnly)return no('eligible-not-queued');
  tx.create(lock,{saleId,kind:'original',createdAt:FieldValue.serverTimestamp()});
  tx.create(existing.ref,{kind:'original',state:'ready_for_delivery',saleId,invoiceNo:sale.invoiceNo,saleVersion:saleSnap.updateTime,modelDigest,
    sellerSnapshot,sellerVersion:settings.updateTime,...(businessRoute?.mode==='visual'?{businessWorkflowGeneration:businessRoute.generation,businessWorkflowDigest:businessRoute.digest}:{}),...(manualReview?{manualReviewed:true}:{}),permissionVersion:permission.permissionVersion,permissionRevision:permission.revision,
    customerId:permission.customerId,deliveryConfigVersion:gate.version,templateId:gate.templateId,templateName:gate.templateName,
    templateLanguage:gate.templateLanguage,templateBody:gate.templateBody,...(register?{registerRequestedBy:register.actor}:{}),createdAt:FieldValue.serverTimestamp()});
  return {queued:true,reason:'staged'} as const;
 },inspectOnly?{readOnly:true}:undefined);
}

/** Owner-only, bounded exact numbered invoice diagnostic. Only return a
 * small delivery-state summary, never a phone number, customer data, credentials,
 * provider IDs or PDF. No queue, payment, billing or provider side effects. */
export async function inspectPosInvoiceDelivery(db:Firestore,uid:string,input:unknown,now=Timestamp.now()){
 if(!id(uid)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).join(',')!=='invoiceNo')throw Error('Invalid invoice diagnostic request.');
 const value=(input as {invoiceNo?:unknown}).invoiceNo;
 if(typeof value!=='string'||value.length>100||!value.trim()||!/^[A-Za-z0-9_\/-]+$/.test(value.trim()))throw Error('Invalid invoice diagnostic request.');
 const invoiceNo=value.trim();
 const found=await db.runTransaction(async tx=>{
  const p=(await tx.get(db.doc('users/'+uid))).data();
  if(p?.status!=='active'||!['owner','super_admin'].includes(p.role))throw Error('Invoice diagnostic access denied.');
  const matches=await tx.get(db.collection('sales').where('invoiceNo','==',invoiceNo).limit(2));
  if(matches.size!==1)return {result:{state:'not_available',reason:matches.empty?'invoice-not-found':'duplicate-invoice-number'}};
  const sale=matches.docs[0];
  if(!['store','exhibition'].includes(sale.data().channel))return {result:{state:'not_available',reason:'unsupported-channel'}};
  const record=(await tx.get(db.doc('whatsappInvoiceOutbox/'+sale.id))).data();
  if(record){
   const states=['ready_for_delivery','claimed','sending','sent','delivered','read','held','rejected','uncertain','failed'];
   const reasons=['line','template','pdf','upload','permission','automation'];
   if(record.kind!=='original'||record.saleId!==sale.id||record.invoiceNo!==invoiceNo||!states.includes(record.state))return {result:{state:'not_available',reason:'job-review'}};
   return {result:{state:String(record.state),reason:reasons.includes(record.holdReason)?String(record.holdReason):null}};
  }
  return {saleId:sale.id};
 },{readOnly:true});
 if(found.result)return found.result;
 if(!found.saleId)return {state:'not_available',reason:'invoice-not-found'};
 const decision=await enqueueOriginalInvoice(db,found.saleId,now,undefined,true);
 return {state:'not_queued',reason:decision.reason};
}

/** One-click original delivery only. No permission grant, recipient override,
 * historical resend, sale mutation or external network request. */
export async function queueSalesRegisterInvoice(db:Firestore,uid:string,input:unknown,now=Timestamp.now()){
 if(!id(uid)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='customerId,invoiceNo,mobile,saleId')throw Error('Invalid Sales Register invoice request.');
 const d=input as Record<string,unknown>;
 if(!id(d.saleId)||!id(d.customerId)||typeof d.invoiceNo!=='string'||!d.invoiceNo||d.invoiceNo.length>100||!/^[A-Za-z0-9_\/-]+$/.test(d.invoiceNo)||
    typeof d.mobile!=='string'||! /^[6-9]\d{9}$/.test(d.mobile))throw Error('Invalid Sales Register invoice request.');
 return enqueueOriginalInvoice(db,d.saleId,now,undefined,false,{actor:uid,invoiceNo:d.invoiceNo,customerId:d.customerId,mobile:d.mobile});
}

/** Intentional repeat of an already accepted original. Separate durable job
 * per explicit click, never rewrite prior attempts or grant new consent.
 * The original coordinates concurrent requests; unknown provider outcomes
 * still block further sends until reconciled by signed status. */
export async function queueSalesRegisterResend(db:Firestore,uid:string,input:unknown,now=Timestamp.now()){
 if(!id(uid)||!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).sort().join(',')!=='customerId,invoiceNo,mobile,requestId,saleId')throw Error('Invalid Sales Register invoice request.');
 const d=input as Record<string,unknown>;
 if(!id(d.saleId)||!id(d.customerId)||typeof d.invoiceNo!=='string'||!d.invoiceNo||d.invoiceNo.length>100||!/^[A-Za-z0-9_\/-]+$/.test(d.invoiceNo)||
    typeof d.mobile!=='string'||! /^[6-9]\d{9}$/.test(d.mobile)||!uuid(d.requestId))throw Error('Invalid Sales Register invoice request.');
 const saleId=d.saleId,customerId=d.customerId,invoiceNo=d.invoiceNo,mobile=d.mobile,requestId=d.requestId.toLowerCase();
 const jobId='resend_'+hash(uid+':'+saleId+':'+requestId),jobRef=db.doc('whatsappInvoiceOutbox/'+jobId),originalRef=db.doc('whatsappInvoiceOutbox/'+saleId);
 return db.runTransaction(async tx=>{
  const [staff,saleSnap,originalSnap,jobSnap,gateSnap,lineSnap]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('sales/'+saleId)),
   tx.get(originalRef),tx.get(jobRef),tx.get(db.doc('whatsappInvoiceConfig/delivery')),tx.get(db.doc('whatsappInvoiceConfig/intake'))]);
  const p=staff.data(),sale=saleSnap.data(),original=originalSnap.data(),gate=gateSnap.data(),line=lineSnap.data(),job=jobSnap.data();
  if(p?.status!=='active'||!['owner','super_admin','manager','cashier'].includes(p.role)||(p.role==='cashier'&&sale?.createdBy!==uid))throw Error('Sales Register invoice access denied.');
  if(!sale||!['store','exhibition'].includes(sale.channel)||sale.invoiceNo!==invoiceNo||sale.customerId!==customerId||posMobile(sale.customerMobile)!==mobile)return no('invoice-changed');
  if(jobSnap.exists){
   if(job?.kind!=='resend'||job.jobId!==jobId||job.saleId!==saleId||job.invoiceNo!==invoiceNo||job.customerId!==customerId||job.registerRequestedBy!==uid)return no('job-review');
   return {queued:false,reason:'already-recorded',state:String(job.state),resend:true} as const;
  }
  if(!original||original.kind!=='original'||original.saleId!==saleId||original.invoiceNo!==invoiceNo||original.customerId!==customerId||
    !successful(original.state)||typeof original.providerMessageId!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(original.providerMessageId))return no('original-not-sent');
  if(original.latestResendJobId!==undefined){
   if(!resendId(original.latestResendJobId))return no('job-review');
   const last=(await tx.get(db.doc('whatsappInvoiceOutbox/'+original.latestResendJobId))).data();
   if(last?.kind!=='resend'||last.jobId!==original.latestResendJobId||last.saleId!==saleId||last.invoiceNo!==invoiceNo||last.customerId!==customerId)return no('job-review');
   if(!successful(last.state))return {queued:false,reason:'resend-pending',state:String(last.state),resend:true} as const;
  }
  if(sale.status!=='completed'||sale.cancelledAt||sale.lastEditHistoryId||!(original.saleVersion instanceof Timestamp)||!original.saleVersion.isEqual(saleSnap.updateTime!)||!settled(sale))return no('invoice-changed');
  if(gate?.enabled!==true||!Number.isSafeInteger(gate.version)||gate.version<1||gate.phoneNumberId!==line?.phoneNumberId||gate.accountId!==line?.accountId||
    !id(gate.templateId)||gate.templateId!==original.templateId||gate.templateName!==original.templateName||gate.templateLanguage!==original.templateLanguage||gate.templateBody!==original.templateBody)return no('delivery-disabled');
  const lock=(await tx.get(db.doc('whatsappInvoiceOriginals/'+hash(invoiceNo)))).data();
  if(lock?.saleId!==saleId||lock.kind!=='original')return no('original-reserved');
  const same=await tx.get(db.collection('sales').where('invoiceNo','==',invoiceNo).limit(2));
  if(same.size!==1||same.docs[0].id!==saleId)return no('duplicate-invoice-number');
  const permission=await permissionForInvoiceSale(db,tx,saleId,now);
  if(!permission.eligible)return no(permission.reason);
  if(permission.customerId!==customerId||permission.waId!=='91'+mobile)return no('identity');
  try{if(hash(JSON.stringify(invoicePrintModel(sale,original.sellerSnapshot)))!==original.modelDigest)return no('projection-review');}catch{return no('projection-review');}
  tx.create(jobRef,{kind:'resend',jobId,saleId,invoiceNo,customerId,state:'ready_for_delivery',saleVersion:original.saleVersion,
   modelDigest:original.modelDigest,sellerSnapshot:original.sellerSnapshot,sellerVersion:original.sellerVersion,
   permissionVersion:permission.permissionVersion,permissionRevision:permission.revision,deliveryConfigVersion:gate.version,
   templateId:gate.templateId,templateName:gate.templateName,templateLanguage:gate.templateLanguage,templateBody:gate.templateBody,
   registerRequestedBy:uid,createdAt:FieldValue.serverTimestamp()});
  tx.update(originalRef,{latestResendJobId:jobId});
  return {queued:true,reason:'staged',resend:true} as const;
 });
}
