import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {defineSecret} from 'firebase-functions/params';
import {checkDeliveredDateEvidence,downloadDeliveredDatePdf,verifyArchiveBytes,type DeliveredDateEvidence} from '../whatsapp/deliveredInvoiceDateEvidence.js';
import {callableCors} from '../config/cors.js';
import {buildExhibitionStockCorrectionReview} from './reviewExhibitionStockCorrection.js';

const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const key=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
function requireState(v:unknown,m:string):asserts v {if(!v)throw new HttpsError('failed-precondition',m);}
const stamp=FieldValue.serverTimestamp;
const sameTime=(a:unknown,b:unknown)=>a instanceof Timestamp&&b instanceof Timestamp&&a.isEqual(b);
const mobile=(v:unknown)=>/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(String(v??''))?.[1]??'';
type Input={eventId:string;saleId:string;invoiceNo:string;reviewDigest:string;reason:string;neverIssued?:true;physicalBatchConfirmed?:true;transferConfirmed?:true};
function parse(input:unknown):Input{
 const d=input as Input;
 const simple=d&&d.transferConfirmed===true;
 const shape=simple?'eventId,invoiceNo,reviewDigest,saleId,transferConfirmed':'eventId,invoiceNo,neverIssued,physicalBatchConfirmed,reason,reviewDigest,saleId';
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!==shape||!key(d.eventId)||!key(d.saleId)||typeof d.invoiceNo!=='string'||!d.invoiceNo.trim()||d.invoiceNo.length>120||typeof d.reviewDigest!=='string'||!/^[a-f0-9]{64}$/.test(d.reviewDigest)||(!simple&&(typeof d.reason!=='string'||d.reason.trim().length<12||d.reason.length>500||d.neverIssued!==true||d.physicalBatchConfirmed!==true)))throw new HttpsError('invalid-argument','Review one invoice and confirm the transfer.');
 return simple?{...d,reason:'Incorrect sales channel: Store to Exhibition'}:{...d,reason:d.reason.trim()};
}
const invoiceFields=['customerId','customerType','customerName','customerMobile','customerAlternateMobile','customerGstin','customerState','customerStateCode','customerAddress','items','subtotal','total','currency','saleDate','createdBy','gstSnapshot','paymentMode','paymentStatus','paidAmount','balanceDue','netBalanceDue','dueDate','paymentBreakdown','paymentTerminal','paymentReference','paymentConfirmed','paymentRecordedAt','paymentRecordedBy'];

/** Payment is carried over unchanged. The original invoice number remains
 * cancelled, and an EX replacement is issued in the same transaction as both
 * sides of the stock correction. No direct client mutation or automatic send. */
export async function replaceStoreInvoice(db:Firestore,uid:string,input:unknown,phoneId='',accessToken='',fetcher:typeof fetch=fetch){
 const d=parse(input);
 const originalRef=db.doc('sales/'+d.saleId),auditRef=db.doc('invoiceCancellationAudits/'+d.saleId);
 const replacementRef=db.doc('sales/channel_fix_'+hash(d.saleId));
 const intent=hash([uid,d]);
 const archiveRef=db.doc('issuedExhibitionReplacementArchives/'+d.saleId);
 // Provider GET is outside the write transaction. Authenticate and bind the
 // exact immutable original first; revalidate the proof before every commit.
 let delivered:DeliveredDateEvidence|undefined,bytes:Buffer|undefined;
 if(d.transferConfirmed){
  delivered=await db.runTransaction(async tx=>{
   const [actor,orig,audit]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(originalRef),tx.get(auditRef)]);
   if(actor.get('status')!=='active'||actor.get('role')!=='super_admin')throw new HttpsError('permission-denied','Active Super Admin required.');
   if(audit.exists)return undefined; // Main transaction validates idempotent receipt.
   const review=await buildExhibitionStockCorrectionReview(db,tx,uid,{eventId:d.eventId,invoices:[{saleId:d.saleId,invoiceNo:d.invoiceNo}]});
   requireState(review.reviewDigest===d.reviewDigest&&review.allRecordsReadyForTransfer,'Invoice, stock, delivery or sequence changed. Refresh and review again.');
   requireState(!(await tx.get(archiveRef)).exists,'Original PDF archive already exists. Reconcile before retrying.');
   const evidence=review.invoiceReviews[0].issuedPdfEvidence;
   if(evidence.state!=='original-pdf-metadata-verified')return undefined;
   const proof=await checkDeliveredDateEvidence(db,tx,orig,orig.data()!);
   requireState(proof.proofDigest===evidence.metadataProofDigest,'Original PDF evidence changed. Refresh and review again.');
   return proof;
  },{readOnly:true});
  if(delivered)bytes=await downloadDeliveredDatePdf(delivered,phoneId,accessToken,fetcher);
 }
 return db.runTransaction(async tx=>{
  const [actor,orig,audit,replacement]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(originalRef),tx.get(auditRef),tx.get(replacementRef)]);
  if(actor.get('status')!=='active'||actor.get('role')!=='super_admin')throw new HttpsError('permission-denied','Active Super Admin required.');
  if(audit.exists){
   requireState(audit.get('correctionType')==='store_to_exhibition'&&audit.get('intent')===intent&&orig.get('status')==='cancelled'&&orig.get('replacementSaleId')===replacementRef.id&&replacement.exists&&replacement.get('replacesSaleId')===d.saleId&&replacement.get('invoiceNo')===audit.get('replacementInvoiceNo'),'An existing correction or cancellation conflicts. Refresh and reconcile the linked records.');
   return {saved:true,alreadySaved:true,originalInvoiceNo:d.invoiceNo,replacementSaleId:replacementRef.id,replacementInvoiceNo:String(replacement.get('invoiceNo'))};
  }
  requireState(!replacement.exists,'Replacement ID already exists. Reconcile before proceeding.');
  // Recompute using a transaction, not the client-supplied proposed quantities.
  const review=await buildExhibitionStockCorrectionReview(db,tx,uid,{eventId:d.eventId,invoices:[{saleId:d.saleId,invoiceNo:d.invoiceNo}]});
  requireState(review.reviewDigest===d.reviewDigest,'Invoice, stock, sequence or period changed. Refresh and review again.');
  requireState(d.transferConfirmed?review.allRecordsReadyForTransfer:review.allRecordsReadyForSeparateApproval,'Unresolved stock, delivery or financial evidence. No correction applied.');
  const s=orig.data()!;
  const deliveryReview=review.invoiceReviews[0];
  requireState(!(await tx.get(archiveRef)).exists,'Original PDF archive already exists. Reconcile before retrying.');
  if(deliveryReview.issuedPdfEvidence.state==='original-pdf-metadata-verified'){
   const proof=await checkDeliveredDateEvidence(db,tx,orig,s);
   requireState(delivered&&bytes&&proof.proofDigest===delivered.proofDigest&&proof.proofDigest===deliveryReview.issuedPdfEvidence.metadataProofDigest&&verifyArchiveBytes(bytes,proof.pdfSha256),'Exact original PDF must be preserved before transfer. No correction applied.');
  }else requireState(!delivered&&!bytes,'Original delivery changed. Refresh and review again.');
  requireState(s.subtotal===s.total&&s.currency==='INR'&&s.items.every((i:DocumentData)=>typeof i.lineTotal==='number'&&Number.isFinite(i.lineTotal)&&i.lineTotal>=0)&&Math.round(s.items.reduce((a:number,i:DocumentData)=>a+i.lineTotal,0)*100)===Math.round(s.total*100),'Original invoice amounts are incomplete or inconsistent.');
  requireState(!s.source||s.source==='pos','Non-POS source requires a separate correction.');
  const amounts=['grossValue','taxableValue','cgst','sgst','igst','totalTax'];
  const paise=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-5?Math.round(v*100):NaN;
  requireState(s.items.every((i:DocumentData)=>i.gstSnapshot?.calculation==='inclusive'&&i.gstSnapshot.placeOfSupplyStateCode==='29'&&paise(i.gstSnapshot.grossValue)===paise(i.lineTotal)&&paise(i.gstSnapshot.taxableValue)+paise(i.gstSnapshot.totalTax)===paise(i.lineTotal)&&paise(i.gstSnapshot.cgst)+paise(i.gstSnapshot.sgst)===paise(i.gstSnapshot.totalTax)&&i.gstSnapshot.igst===0)&&amounts.every(k=>s.items.reduce((n:number,i:DocumentData)=>n+paise(i.gstSnapshot[k]),0)===paise(s.gstSnapshot[k])),'Individual GST lines do not reconcile to the original invoice.');
  const event=(await tx.get(db.doc('exhibitionEvents/'+d.eventId))).data()!;
  const plans=[];
  const used=new Set<string>();
  for(const row of review.rows){
   const targets=row.targets.filter(t=>t.eligibleTransfer&&t.combinedAvailable);
   requireState(targets.length===1,'Exactly one proven target batch is required.');
   const target=targets[0];
   requireState(target.unitCost===row.source.unitCost,'Batch cost differs. Accounts must review the cost correction first.');
   requireState(!used.has(row.source.batchId)&&!used.has(target.batchId),'Repeated batch allocation requires a separate stock review.');
   used.add(row.source.batchId);used.add(target.batchId);
   const sourceRef=db.doc('inventoryBatches/'+row.source.batchId),targetRef=db.doc('inventoryBatches/'+target.batchId);
   const [source,dest,originalMovement]=await Promise.all([tx.get(sourceRef),tx.get(targetRef),tx.get(db.doc('inventoryMovements/'+row.movementId))]);
   requireState(source.exists&&dest.exists&&originalMovement.exists,'Original or target lot changed.');
   const m=originalMovement.data()!;
   requireState(m.unitCost==null||m.unitCost===row.source.unitCost,'Original movement cost conflicts with the batch cost.');
   const rev=db.doc('inventoryMovements/channel_restore_'+hash([d.saleId,row.movementId])),out=db.doc('inventoryMovements/channel_deduct_'+hash([d.saleId,row.movementId]));
   const [r,o]=await Promise.all([tx.get(rev),tx.get(out)]);
   requireState(!r.exists&&!o.exists,'Correction movements already exist. Reconcile before retrying.');
   plans.push({row,target,sourceRef,targetRef,source:source.data()!,dest:dest.data()!,m,rev,out});
  }
  const invoiceNo=review.numbering.nextCandidate;
  const result={saved:true,originalInvoiceNo:d.invoiceNo,replacementSaleId:replacementRef.id,replacementInvoiceNo:invoiceNo};
  // Normal POS customer + exhibition lead identity, without new customer or order count.
  let customerPlan:{ref:FirebaseFirestore.DocumentReference;patch:DocumentData}|null=null;
  let posLeadPlan:{ref:FirebaseFirestore.DocumentReference;patch:DocumentData}|null=null;
  let eventLeadPlan:{ref:FirebaseFirestore.DocumentReference;patch:DocumentData;existing:boolean}|null=null;
  let followUp:DocumentData|null=null;
  if(s.customerId){
   requireState(key(s.customerId)&&mobile(s.customerMobile),'Customer identity needs review.');
   const phone=mobile(s.customerMobile),customerRef=db.doc('customers/'+s.customerId),posLeadRef=db.doc('leads/pos_mobile_'+phone);
   const eventKey=d.eventId.toLowerCase().replace(/[^a-z0-9_-]+/g,'_').replace(/^_+|_+$/g,'').slice(0,48);
   const eventLeadRef=db.doc('leads/exh_'+eventKey+'_'+s.customerId);
   const [customer,posLead,eventLead,assignment,latestLinks,convertedLinks]=await Promise.all([tx.get(customerRef),tx.get(posLeadRef),tx.get(eventLeadRef),tx.get(db.doc('businessSettings/crmAssignment')),tx.get(db.collection('leads').where('latestInvoiceNo','==',d.invoiceNo).limit(21)),tx.get(db.collection('leads').where('convertedInvoiceNos','array-contains',d.invoiceNo).limit(21))]);
   const c=customer.data(),p=posLead.data(),l=eventLead.data()??{};
   requireState(c?.status==='active'&&mobile(c.mobile)===phone&&(!c.mobileNormalized||c.mobileNormalized===phone)&&Number.isSafeInteger(c.totalOrders)&&c.totalOrders>0,'Customer record requires reconciliation.');
   requireState(p&&p.customerId===s.customerId&&mobile(p.mobile)===phone,'Existing POS customer lead needs reconciliation.');
   requireState([...latestLinks.docs,...convertedLinks.docs].every(x=>x.id===posLeadRef.id),'Another CRM lead references the original invoice. Reconcile the CRM linkage first.');
   const firstPurchase=sameTime(c.createdAt,s.createdAt)&&c.acquisitionSource==='store'&&c.acquisitionChannel==='store';
   const cp:DocumentData={};
   if(c.lastInvoiceNo===d.invoiceNo)Object.assign(cp,{lastInvoiceNo:invoiceNo,lastPurchaseChannel:'exhibition'});
   if(firstPurchase)Object.assign(cp,{acquisitionSource:'exhibition',acquisitionChannel:'exhibition',acquisitionEventId:d.eventId,acquisitionEventName:event.eventName,acquisitionEventCity:event.city??''});
   if(Object.keys(cp).length)customerPlan={ref:customerRef,patch:{...cp,updatedAt:stamp(),updatedBy:uid}};
   const pp:DocumentData={};
   if(p.latestInvoiceNo===d.invoiceNo)Object.assign(pp,{latestInvoiceNo:invoiceNo,latestSaleId:replacementRef.id});
   if(Array.isArray(p.convertedInvoiceNos)&&p.convertedInvoiceNos.includes(d.invoiceNo))pp.convertedInvoiceNos=[...new Set(p.convertedInvoiceNos.map((n:string)=>n===d.invoiceNo?invoiceNo:n))];
   if(p.leadNo==='POS-'+d.invoiceNo&&p.source==='POS Store'&&sameTime(p.createdAt,s.createdAt)){
    pp.source='POS Exhibition';
    if(p.stage==='new')pp.stage='follow_up';
    const originalNote='Customer purchased through POS. First invoice: '+d.invoiceNo+'. Assign to a telecaller for repeat-purchase follow-up.';
    if(p.notes===originalNote)pp.notes='Exhibition purchase already completed. Replacement invoice: '+invoiceNo+'. Original cancelled: '+d.invoiceNo+'.';
   }
   if(Object.keys(pp).length)posLeadPlan={ref:posLeadRef,patch:{...pp,updatedAt:stamp(),updatedBy:uid}};
   const prior=l.convertedInvoiceNos??[];
   requireState(!eventLead.exists||(l.source==='Exhibition'&&l.customerId===s.customerId&&mobile(l.mobile)===phone&&(!l.exhibitionId||l.exhibitionId===d.eventId)&&Array.isArray(prior)&&prior.every((n:unknown)=>typeof n==='string')&&!prior.includes(invoiceNo)&&Number.isFinite(l.estimatedValue)&&l.estimatedValue>=0),'Exhibition CRM lead needs reconciliation.');
   const a=assignment.data(),assigned=a?.enabled===true&&key(a.defaultAssigneeUid);
   const assigneeUid=assigned?a!.defaultAssigneeUid:(p.assignedToUid||uid),assignee=assigned?(a!.defaultAssigneeName??''):(p.assignedTo||actor.get('displayName')||'Exhibition Team');
   const summary=s.items.map((i:DocumentData)=>String(i.productName??'')).join(', ').slice(0,500);
   followUp={sourceChannel:'exhibition',dueAt:Timestamp.fromMillis(Date.now()+86400000),status:'pending',assignedToUid:assigneeUid,assignedToName:assignee,productSummary:summary,saleTotal:s.total,createdAt:stamp(),createdBy:uid,callHistory:[]};
   const converted={stage:'converted',estimatedValue:(eventLead.exists?l.estimatedValue:0)+s.total,latestInvoiceNo:invoiceNo,latestSaleId:replacementRef.id,convertedInvoiceNos:[...prior,invoiceNo],convertedAt:l.convertedAt??stamp(),convertedBy:l.convertedBy??uid,updatedAt:stamp(),updatedBy:uid};
   eventLeadPlan={ref:eventLeadRef,existing:eventLead.exists,patch:eventLead.exists?converted:{
    leadNo:'EXH-'+event.startDate.replace(/-/g,'')+'-'+s.customerId.slice(-6).toUpperCase(),name:s.customerName,mobile:phone,alternateMobile:s.customerAlternateMobile??'',email:'',address:'',city:'',state:'',pincode:'',postOffice:'',customerType:'retail',interest:summary,source:'Exhibition',priority:'normal',assignedTo:assignee,assignedToUid:assigneeUid,followUpDate:'',notes:'Exhibition purchase corrected from '+d.invoiceNo+'.',customerId:s.customerId,exhibitionId:d.eventId,exhibitionName:event.eventName,exhibitionVenue:event.venue??'',exhibitionCity:event.city??'',createdAt:stamp(),createdBy:uid,...converted,
   }};
  }
  // ALL reads above, writes below. Source/target quantities never come from the client.
  for(const p of plans){
   const {row,target,m,rev,out}=p;
   const sourcePatch={remainingQty:(Math.round(row.source.before*1e8)+Math.round(row.quantity*1e8))/1e8,status:'active',lastMovementId:rev.id,updatedAt:stamp(),lastSaleId:p.source.lastSaleId===d.saleId?'':(p.source.lastSaleId??'')};
   const targetPatch={remainingQty:target.combinedAfter!,status:target.combinedAfter===0?'depleted':'active',lastMovementId:out.id,updatedAt:stamp(),lastSaleId:replacementRef.id};
   tx.update(p.sourceRef,{...sourcePatch,updatedBy:uid});tx.update(db.doc('posStockBatches/'+row.source.batchId),sourcePatch);
   tx.update(p.targetRef,{...targetPatch,updatedBy:uid});tx.update(db.doc('posStockBatches/'+target.batchId),targetPatch);
   const movementBase={productId:row.productId,productName:row.productName,sku:m.sku??'',batchNo:row.batchNo,quantity:row.quantity,unitCost:row.source.unitCost,movementDate:s.saleDate,createdAt:stamp(),createdBy:uid};
   tx.create(rev,{...movementBase,type:'invoice_cancel_reversal',channel:'store',warehouseId:'store',warehouseType:'store',sourceType:'invoice_cancel',sourceId:d.saleId,sourceDocumentNo:d.invoiceNo,referenceNo:d.invoiceNo,batchId:row.source.batchId,reversalOfMovementId:row.movementId,cancellationId:d.saleId,replacementSaleId:replacementRef.id,note:'Restore Store allocation for cancelled invoice; payment retained on linked replacement.'});
   tx.create(out,{...movementBase,type:'sales_out',channel:'exhibition',warehouseId:'exhibition',warehouseType:'exhibition',sourceType:'pos_sale',sourceId:replacementRef.id,sourceDocumentNo:invoiceNo,referenceNo:invoiceNo,batchId:target.batchId,channelCorrectionId:d.saleId,note:'Exhibition allocation for linked replacement invoice.'});
  }
  tx.create(replacementRef,{
   ...Object.fromEntries(invoiceFields.filter(k=>Object.hasOwn(s,k)).map(k=>[k,s[k]])),
   invoiceNo,invoiceSequenceId:review.numbering.sequenceId,invoiceSequenceNumber:review.numbering.currentNumber+1,
   channel:'exhibition',transactionChannel:'exhibition',status:'completed',acquisitionSource:'exhibition',
   exhibitionId:d.eventId,exhibitionName:event.eventName,exhibitionVenue:event.venue??'',exhibitionCity:event.city??'',exhibitionState:event.state,exhibitionPincode:event.pincode??'',exhibitionStartDate:event.startDate,exhibitionEndDate:event.endDate,
   invoiceIssueDate:review.today,invoiceIssuedAt:stamp(),createdAt:stamp(),originalSaleCreatedAt:s.createdAt,saleDateBackdated:s.saleDate<review.today,
   replacesSaleId:d.saleId,replacesInvoiceNo:d.invoiceNo,channelCorrectionId:d.saleId,channelCorrectionRecordedAt:stamp(),channelCorrectionRecordedBy:uid,
   ...(followUp?{crmFollowUp:followUp}:{}),
  });
  tx.update(db.doc('invoiceSequences/'+review.numbering.sequenceId),{lastNumber:review.numbering.currentNumber+1,lastInvoiceNo:invoiceNo,lastSaleId:replacementRef.id,updatedAt:stamp(),updatedBy:uid});
  tx.update(originalRef,{status:'cancelled',cancellationId:d.saleId,cancellationReason:d.reason,cancelledAt:stamp(),cancelledBy:uid,replacementSaleId:replacementRef.id,replacementInvoiceNo:invoiceNo,channelCorrectionId:d.saleId,updatedAt:stamp(),updatedBy:uid});
  if(delivered&&bytes)tx.create(archiveRef,{...delivered,bytes,replacementSaleId:replacementRef.id,replacementInvoiceNo:invoiceNo,createdAt:stamp()});
  tx.create(auditRef,{correctionType:'store_to_exhibition',intent,saleId:d.saleId,invoiceNo:d.invoiceNo,replacementSaleId:replacementRef.id,replacementInvoiceNo:invoiceNo,actor:uid,reason:d.reason,...(d.transferConfirmed?{transferConfirmed:true,originalDeliveryState:deliveryReview.delivery.state,originalPdfMetadataProofDigest:deliveryReview.issuedPdfEvidence.metadataProofDigest??null,originalPdfArchived:!!delivered,...(delivered?{originalPdfArchiveId:d.saleId,originalPdfSha256:delivered.pdfSha256}: {})}:{neverIssued:true,physicalBatchConfirmed:true}),originalSaleVersion:orig.updateTime!,eventId:d.eventId,reviewDigest:d.reviewDigest,originalSaleDate:s.saleDate,originalIssueDate:s.invoiceIssueDate,originalTotal:s.total,originalPaidAmount:s.paidAmount,originalStatus:s.status,originalPaymentStatus:s.paymentStatus,paymentRetained:true,originalMovementIds:plans.map(p=>p.row.movementId),reversalMovementIds:plans.map(p=>p.rev.id),replacementMovementIds:plans.map(p=>p.out.id),createdAt:stamp()});
  if(customerPlan)tx.update(customerPlan.ref,customerPlan.patch);
  if(posLeadPlan)tx.update(posLeadPlan.ref,posLeadPlan.patch);
  if(eventLeadPlan)eventLeadPlan.existing?tx.update(eventLeadPlan.ref,eventLeadPlan.patch):tx.create(eventLeadPlan.ref,eventLeadPlan.patch);
  return {...result,alreadySaved:false};
 });
}
const TOKEN=defineSecret('WHATSAPP_ACCESS_TOKEN'),PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
export const replaceStoreInvoiceWithExhibition=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[TOKEN,PHONE]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return replaceStoreInvoice(getFirestore(),req.auth.uid,req.data,PHONE.value()?.trim(),TOKEN.value());
});
