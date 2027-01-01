import {createHash} from 'node:crypto';
import {getFirestore,Timestamp,type DocumentSnapshot,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {checkDeliveredDateEvidence} from '../whatsapp/deliveredInvoiceDateEvidence.js';
import {lotIssueCodes,invoiceDeliveryEvidence,independentOpeningLotEvidence} from './exhibitionCorrectionDiagnostics.js';
import {channelWarehouse} from '../inventory/channelWarehouse.js';
import {eventDays,isDate} from '../exhibition/exhibitionPredictorMath.js';

const roles=new Set(['owner','super_admin','manager']); // Preview only; any future cancellation/EX replacement requires separately authorized release.
const allowed=(p:Record<string,any>|undefined)=>p?.status==='active'&&roles.has(p.role);
const key=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const rawHash=(v:string)=>createHash('sha256').update(v).digest('hex');
const version=(s:DocumentSnapshot)=>s.updateTime?hash([s.id,s.updateTime.seconds,s.updateTime.nanoseconds]):null;
const day=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const fail=(m:string):never=>{throw new HttpsError('failed-precondition',m);};
const exact=(v:any,keys:string)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===keys;
const scaled=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*1e8))&&Math.abs(Math.round(v*1e8)/1e8-v)<=1e-9?Math.round(v*1e8):null;
const money=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-4?Math.round(v*100):null;
const gstOk=(v:any,total:unknown)=>{const g=v?.gstSnapshot,amount=money(total),base=money(g?.taxableValue),tax=money(g?.totalTax),cgst=money(g?.cgst),sgst=money(g?.sgst),igst=money(g?.igst);return amount!==null&&base!==null&&tax!==null&&cgst!==null&&sgst!==null&&igst===0&&money(g?.grossValue)===amount&&base+tax===amount&&cgst+sgst===tax&&g?.version===1&&g?.calculation==='inclusive'&&g?.sellerStateCode==='29'&&g?.placeOfSupplyStateCode==='29'&&v?.customerStateCode==='29';};
const locked=(s:any)=>['locked','isLocked','gstFiledAt','taxFiledAt','gstFiled','gstLocked','taxLocked','periodClosed','accountingLocked','eInvoiceId','irnNumber','irn','eInvoiceIrn','ewayBillNo','eWayBillNo','ewayBillNumber','cancelledAt','cancellationId','saleDateCorrectionId','offlineQueueId','openingStockHistoricalReconciliationId'].some(k=>Boolean(s[k]))||Boolean(s.eInvoice?.irn)||Boolean(s.eWayBill?.number);
const validCost=(c:unknown):c is number=>typeof c==='number'&&Number.isFinite(c)&&c>0&&c<=10000000;
const lotOk=(b:any,p:any,warehouse:string,verifiedInitialMovement=false,eventId="")=>{
 const qty=scaled(b?.remainingQty),cap=scaled(b?.quantityReceived);
 return !!b&&!!p&&key(b.productId)&&b.productId===p.productId&&typeof b.batchNo==='string'&&!!b.batchNo&&b.batchNo===p.batchNo
 &&b.warehouseId===warehouse&&b.warehouseType===warehouse&&p.warehouseId===warehouse&&p.warehouseType===warehouse
 &&qty!==null&&qty===scaled(p.remainingQty)&&cap!==null&&qty<=cap&&b.status===(qty===0?'depleted':'active')&&p.status===b.status
 &&b.expiryDate===p.expiryDate&&b.receivedDate===p.receivedDate&&isDate(b.expiryDate)&&b.expiryDate>=day()&&isDate(b.receivedDate)&&b.receivedDate<=day()
 &&!Object.hasOwn(b,'openingStockClosedId')&&!Object.hasOwn(p,'openingStockClosedId')&&!b.openingStockClosed&&!p.openingStockClosed
 &&!b.locked&&!p.locked&&!b.reservedQty&&!p.reservedQty&&(b.exhibitionId??'')===eventId&&(p.exhibitionId??'')===eventId&&(key(b.lastMovementId)&&b.lastMovementId===p.lastMovementId||verifiedInitialMovement&&!b.lastMovementId&&key(b.initialMovementId)&&b.initialMovementId===p.lastMovementId)
 &&validCost(b.unitCost);
};
async function ancestry(db:Firestore,tx:Transaction,lot:DocumentSnapshot,sourceId:string,saleDate:string,saleCreatedAt:Timestamp){
 let current=lot;
 const chain:string[]=[],versions:string[]=[];
 for(let i=0;i<5;i++){
  const b=current.data()!;
  if(!b.sourceTransferId&&!b.sourceBatchId)return {kind:chain.length?'independent-transfer-root':'independent-lot',chain,versions,reason:chain.length?'different-source-root':'no-recorded-transfer-ancestry'};
  if(!key(b.sourceTransferId)||!key(b.sourceBatchId)||chain.includes(b.sourceTransferId))return {kind:'invalid',chain,versions,reason:'missing-or-cyclic-transfer-reference'};
  const [transfer,parent]=await Promise.all([tx.get(db.doc('warehouseTransfers/'+b.sourceTransferId)),tx.get(db.doc('inventoryBatches/'+b.sourceBatchId))]);
  const t=transfer.data(),parentData=parent.data();
  const fromEvent=parentData?.exhibitionId??'',toEvent=b.exhibitionId??'';
  // A same-warehouse split is legitimate only between different exact event
  // partitions. Historical cross-warehouse transfers without event IDs retain
  // their existing proof, but event-linked movements must bind both IDs.
  const scoped=!!fromEvent||!!toEvent||!!t&&(Object.hasOwn(t,'sourceEventId')||Object.hasOwn(t,'destinationEventId'));
  const scopesOk=!scoped||t?.sourceEventId===fromEvent&&t?.destinationEventId===toEvent
    &&(!fromEvent||t?.fromWarehouse==='exhibition')&&(!toEvent||t?.toWarehouse==='exhibition');
  if(!t||!parent.exists||t.status!=='completed'||t.sourceBatchId!==parent.id||t.destinationBatchId!==current.id||t.productId!==b.productId||t.batchNo!==b.batchNo||t.fromWarehouse!==parent.get('warehouseId')||t.toWarehouse!==b.warehouseId||!scopesOk||(t.fromWarehouse===t.toWarehouse&&(!scoped||fromEvent===toEvent))||scaled(t.quantity)===null||t.quantity<=0||!isDate(t.movementDate)||t.movementDate>saleDate||!(t.createdAt instanceof Timestamp)||t.createdAt.toMillis()>saleCreatedAt.toMillis()||!key(t.sourceMovementId)||!key(t.destinationMovementId))return {kind:'invalid',chain,versions,reason:!t||!parent.exists?'transfer-or-parent-missing':t.movementDate>saleDate||(t.createdAt instanceof Timestamp&&t.createdAt.toMillis()>saleCreatedAt.toMillis())?'transfer-after-sale':'transfer-identity-or-metadata-conflict'};
  const [out,into]=await Promise.all([tx.get(db.doc('inventoryMovements/'+t.sourceMovementId)),tx.get(db.doc('inventoryMovements/'+t.destinationMovementId))]);
  const o=out.data(),n=into.data();
  if(!o||!n||!(o.createdAt instanceof Timestamp)||!(n.createdAt instanceof Timestamp)||o.createdAt.toMillis()>saleCreatedAt.toMillis()||n.createdAt.toMillis()>saleCreatedAt.toMillis()||(scoped&&((o.exhibitionId??'')!==fromEvent||(n.exhibitionId??'')!==toEvent||o.warehouseId!==t.fromWarehouse||n.warehouseId!==t.toWarehouse))||o.type!=='warehouse_transfer_out'||n.type!=='warehouse_transfer_in'||o.sourceType!=='warehouse_transfer'||n.sourceType!=='warehouse_transfer'||o.sourceId!==transfer.id||n.sourceId!==transfer.id||o.batchId!==parent.id||n.batchId!==current.id||o.relatedBatchId!==current.id||n.relatedBatchId!==parent.id||o.productId!==b.productId||n.productId!==b.productId||o.quantity!==t.quantity||n.quantity!==t.quantity||o.movementDate!==t.movementDate||n.movementDate!==t.movementDate)return {kind:'invalid',chain,versions,reason:!o||!n?'paired-transfer-movement-missing':(o.createdAt instanceof Timestamp&&o.createdAt.toMillis()>saleCreatedAt.toMillis())||(n.createdAt instanceof Timestamp&&n.createdAt.toMillis()>saleCreatedAt.toMillis())?'paired-movement-after-sale':'paired-transfer-movement-conflict'};
  chain.push(transfer.id);versions.push(version(transfer)!,version(parent)!,version(out)!,version(into)!);
  if(parent.id===sourceId)return {kind:'linked-source-transfer',chain,versions,reason:'verified-prior-source-transfer'};
  current=parent;
 }
 return {kind:'invalid',chain,versions,reason:'transfer-depth-limit'};
}
// Both canonical warehouse-transfer writers initialize inventory with
// initialMovementId and the POS projection with lastMovementId. Do not assume
// this is a pristine lot: prove the exact paired receipt and its entire
// (bounded) movement history inside the same transaction used for posting.
async function verifiedInitialTransfer(db:Firestore,tx:Transaction,lot:DocumentSnapshot,mirror:DocumentSnapshot,origin:{kind:string;chain:string[]}){
 const b=lot.data(),p=mirror.data();
 if(origin.kind!=='linked-source-transfer'||!b||!p||Object.hasOwn(b,'lastMovementId')||!key(b.initialMovementId)
  ||b.initialMovementId!==p.lastMovementId||!key(b.sourceTransferId)||origin.chain[0]!==b.sourceTransferId
  ||scaled(b.remainingQty)===null||scaled(b.remainingQty)===0||b.remainingQty!==b.quantityReceived||b.remainingQty!==p.remainingQty)return false;
 const [transfer,movements]=await Promise.all([
  tx.get(db.doc('warehouseTransfers/'+b.sourceTransferId)),
  tx.get(db.collection('inventoryMovements').where('batchId','==',lot.id).limit(2))
 ]);
 const t=transfer.data(),m=movements.docs[0]?.data();
 return !!t&&movements.size===1&&movements.docs[0].id===b.initialMovementId
  &&t.destinationMovementId===b.initialMovementId&&t.destinationBatchId===lot.id&&t.quantity===b.quantityReceived
  &&!!m&&m.type==='warehouse_transfer_in'&&m.sourceType==='warehouse_transfer'&&m.sourceId===transfer.id
  &&m.batchId===lot.id&&m.relatedBatchId===b.sourceBatchId&&m.productId===b.productId&&m.batchNo===b.batchNo
  &&m.quantity===b.quantityReceived&&m.movementDate===t.movementDate;
}
export async function buildExhibitionStockCorrectionReview(db:Firestore,tx:Transaction,uid:string,d:{eventId:string;invoices:{saleId:string;invoiceNo:string}[]}){
 const actor=db.doc('users/'+uid);
  const [u,master,event]=await Promise.all([tx.get(actor),tx.get(db.doc('businessSettings/warehouseLocations')),tx.get(db.doc('exhibitionEvents/'+d.eventId))]);
  if(!allowed(u.data()))throw new HttpsError('permission-denied','Active management role required.');
  if(channelWarehouse(master.data(),'store')!=='store'||channelWarehouse(master.data(),'exhibition')!=='exhibition')fail('Canonical Store and Exhibition warehouse policy is not active.');
  const e=event.data(),today=day();
  if(!e||e.status!=='active'||e.isPosConfig===true||!eventDays(e.startDate,e.endDate).length||today<e.startDate||today>e.endDate||typeof e.eventName!=='string'||!e.eventName.trim())fail('A current canonical exhibition is required.');
  if(e!.stockScopeVersion!==undefined&&e!.stockScopeVersion!==1)fail('Unknown event stock scope version. Review event configuration.');
  const scopedEventId=e!.stockScopeVersion===1?event.id:'';
  if(scopedEventId&&(e!.closedAt!==undefined||e!.closedBy!==undefined||e!.stockReconciliation!==undefined))fail('Completed exhibition stock cannot be reopened by invoice correction.');
  if(e!.state!=='Karnataka')fail('For GST protection this review currently supports Karnataka exhibitions only.');
  const year=Number(today.slice(0,4))-(Number(today.slice(5,7))<4?1:0),fy=year+'-'+String(year+1).slice(-2),sequenceId='exhibition_'+fy.replace('-','_');
  const [settings,sequence,period,active]=await Promise.all([
   tx.get(db.doc('businessSettings/invoice')),tx.get(db.doc('invoiceSequences/'+sequenceId)),
   tx.get(db.doc('invoiceCorrectionPeriods/'+today.slice(0,7))),
   tx.get(db.collection('exhibitionEvents').where('status','==','active').limit(51))
  ]);
  if(!scopedEventId&&(active.size>50||active.docs.filter(d=>d.get('startDate')<=today&&d.get('endDate')>=today).length!==1||!active.docs.some(d=>d.id===event.id)))fail('Exactly one current canonical exhibition must be active for legacy shared stock.');
  const cfg=settings.data()??{},counter=sequence.data(),periodData=period.data(),prefixes=['store','exhibition','online','b2b'].map((k,i)=>cfg[k+'InvoicePrefix']??['INV-','EX-','ONL-','B2B-'][i]);
  if(prefixes.some(p=>typeof p!=='string'||!/^[A-Za-z0-9_-]{1,12}$/.test(p))||new Set(prefixes.map(p=>p.toUpperCase())).size!==4||!counter||counter.series!=='exhibition'||counter.financialYear!==fy||!Number.isSafeInteger(counter.lastNumber)||counter.lastNumber<0||counter.lastNumber+d.invoices.length>999999)fail('Current EX invoice counter or numbering settings need review.');
  const series=prefixes[1]+fy+'/',next=counter!.lastNumber+1,candidate=series+String(next).padStart(6,'0');
  const [printed,linked,periodAudit]=await Promise.all([tx.get(db.collection('sales').where('invoiceNo','>=',candidate).where('invoiceNo','<=',series+'\uf8ff').limit(1).select('invoiceNo')),tx.get(db.collection('sales').where('invoiceSequenceId','==',sequenceId).where('invoiceSequenceNumber','>=',next).limit(1).select('invoiceSequenceNumber')),typeof periodData?.auditId==='string'&&/^[a-f0-9]{64}$/.test(periodData.auditId)?tx.get(db.doc('invoiceCorrectionPeriodHistory/'+periodData.auditId)):Promise.resolve(null)]);
  if(!printed.empty||!linked.empty)fail('EX sequence conflicts with existing invoices; no replacement number reserved.');
  const audit=periodAudit?.data(),periodOpen=periodData?.period===today.slice(0,7)&&periodData.status==='open'&&periodData.accountingOpen===true&&periodData.taxOpen===true&&audit?.actor===periodData.updatedBy&&audit?.after?.auditId===periodData.auditId&&audit?.after?.period===periodData.period&&audit?.after?.status==='open'&&audit?.after?.taxOpen===true&&audit?.after?.accountingOpen===true;
  const rows=[];let totalMovements=0;const invoiceReviews=[];
  const sourceTotal=new Map<string,number>();
  const destDemand=new Map<string,number>();
  for(const identity of d.invoices as {saleId:string;invoiceNo:string}[]){
   const sale=await tx.get(db.doc('sales/'+identity.saleId)),s=sale.data(),label=identity.invoiceNo+': ';
   if(!s||s.channel!=='store'||s.transactionChannel!=='store'||s.invoiceNo!==identity.invoiceNo||s.status!=='completed'||s.exhibitionId||s.reportingAttribution!==undefined||s.adjustedStock||s.stockShortageLines?.length||s.stockDeficitId||s.stockFulfilmentStatus==='shortage_pending'||s.lastSalesReturnId||s.lastCreditNoteId||(s.creditNoteAmount!==undefined&&s.creditNoteAmount!==0)||s.lastEditHistoryId||s.sourceOrderId||s.appOrderId||s.orderId||s.lastReceiptId||!isDate(s.saleDate)||s.saleDate<e!.startDate||s.saleDate>e!.endDate||s.saleDate>today||!(s.createdAt instanceof Timestamp)||!Array.isArray(s.items)||!s.items.length||s.items.length>20)fail(label+'Invoice requires manual review.');
   // Payments are carried over verbatim; the transfer never collects or refunds money.
   const legacyPaymentEligible=s!.paymentMode==='UPI'&&s!.paymentStatus==='paid'&&typeof s!.total==='number'&&s!.total>0&&s!.paidAmount===s!.total&&s!.balanceDue===0&&(s!.netBalanceDue==null||s!.netBalanceDue===0)&&!s!.paymentBreakdown;
   const [exactSale,movements,returns,notes,progress,reservation,outbox,attempts,linkedOutbox,dispatch,cancelAudit,deletionAudit,archive,...financialLinks]=await Promise.all([
    tx.get(db.collection('sales').where('invoiceNo','==',identity.invoiceNo).limit(2)),
    tx.get(db.collection('inventoryMovements').where('sourceId','==',identity.saleId).limit(61)),
    tx.get(db.collection('salesReturns').where('saleId','==',identity.saleId).limit(1)),
    tx.get(db.collection('customerCreditNotes').where('saleId','==',identity.saleId).limit(1)),
    tx.get(db.collection('salesReturnProgress').where('saleId','==',identity.saleId).limit(1)),
    tx.get(db.doc('whatsappInvoiceOriginals/'+rawHash(identity.invoiceNo))),
    tx.get(db.doc('whatsappInvoiceOutbox/'+identity.saleId)),
    tx.get(db.collection('whatsappInvoiceSendAttempts').where('saleId','==',identity.saleId).limit(1)),
    tx.get(db.collection('whatsappInvoiceOutbox').where('saleId','==',identity.saleId).limit(1)),
    tx.get(db.doc('dispatchOrders/'+identity.saleId)),
    tx.get(db.doc('invoiceCancellationAudits/'+identity.saleId)),
    tx.get(db.doc('salesDeletionAudits/'+identity.saleId)),
    tx.get(db.doc('whatsappOriginalInvoiceDateArchives/'+identity.saleId)),
    ...['customerReceipts','salesReturns','customerCreditNotes','salesReturnProgress','journalEntries'].map(table=>tx.get(db.collection(table).where('invoiceNo','==',identity.invoiceNo).limit(1))),
    ...['customerReceipts','journalEntries'].map(table=>tx.get(db.collection(table).where('saleId','==',identity.saleId).limit(1))),
    tx.get(db.collection('journalEntries').where('reference','==',identity.invoiceNo).limit(1)),
    tx.get(db.collection('journalEntries').where('reference','==',identity.saleId).limit(1)),
    tx.get(db.collection('journalEntries').where('sourceId','==',identity.saleId).limit(1))
   ]);
   totalMovements+=movements.size;if(totalMovements>40)fail('Select fewer invoices for a bounded stock review.');
   if(exactSale.size!==1||exactSale.docs[0].id!==sale.id||movements.empty||movements.size>60||!returns.empty||!notes.empty||!progress.empty)fail(label+'Duplicate or adjusted stock/return evidence requires review.');
   const blockers:string[]=[];
   if(!periodOpen)blockers.push('Current accounting and GST month requires verified owner approval.');
   if(locked(s))blockers.push('Locked, e-invoiced, filed, previously corrected or cancelled record.');
   if(s!.saleDate.slice(0,7)!==today.slice(0,7)||!isDate(s!.invoiceIssueDate)||s!.invoiceIssueDate.slice(0,7)!==today.slice(0,7)||s!.invoiceIssueDate>today||s!.saleDate>s!.invoiceIssueDate||!(s!.invoiceIssuedAt instanceof Timestamp)||!s!.createdAt.isEqual(s!.invoiceIssuedAt))blockers.push('Original sale and issue dates must be within the current open month.');
   if(!gstOk(s,s!.total))blockers.push('Original GST snapshot is missing or cannot be preserved for a Karnataka Exhibition replacement.');
   if(s!.invoiceSequenceId!=='store_'+fy.replace('-','_')||!Number.isSafeInteger(s!.invoiceSequenceNumber)||s!.invoiceSequenceNumber<1||s!.invoiceNo!==prefixes[0]+fy+'/'+String(s!.invoiceSequenceNumber).padStart(6,'0'))blockers.push('Original Store numbering metadata requires finance review.');
   const hasDeliveryHistory=reservation.exists||outbox.exists||!attempts.empty||!linkedOutbox.empty||archive.exists;
   if(dispatch.exists||cancelAudit.exists||deletionAudit.exists||financialLinks.some(x=>!x.empty)||s!.sourceLeadId||s!.sourceLeadCampaignId||s!.sourcePaymentId||s!.crmFollowUp)blockers.push('Linked financial, CRM, dispatch or cancellation records require reconciliation.');
   if(s!.cashierShiftId)blockers.push('Linked cashier shift must be reconciled separately.');
   const delivery=await invoiceDeliveryEvidence(db,tx,sale.id,identity.invoiceNo,outbox,reservation.exists||!attempts.empty||!linkedOutbox.empty||archive.exists);
   let issuedPdfEvidence:{state:string;metadataProofDigest?:string;downloadVerified:false}={state:'not-applicable-or-unresolved',downloadVerified:false};
   if(['sent','delivered','read'].includes(String(delivery.state))||['sent','delivered','read'].includes(String(delivery.recordedState))){
    if(!['owner','super_admin'].includes(String(u.get('role'))))issuedPdfEvidence={state:'owner-review-required',downloadVerified:false};
    else if(!['delivered','read'].includes(String(delivery.state))||!delivery.verifiedProviderBinding)issuedPdfEvidence={state:'delivery-bound-proof-incomplete',downloadVerified:false};
    else try{
     const proof=await checkDeliveredDateEvidence(db,tx,sale,s!);
     issuedPdfEvidence={state:'original-pdf-metadata-verified',metadataProofDigest:proof.proofDigest,downloadVerified:false};
    }catch(error){
     if(!(error instanceof HttpsError)||error.code!=='failed-precondition')throw error;
     issuedPdfEvidence={state:'exact-original-pdf-evidence-needs-review',downloadVerified:false};
    }
   }
   // A completed send is historical evidence, not a reason to prevent a channel correction.
   // Pending/uncertain or multiple sends are not safe to race against cancellation.
   const deliveredTransferEligible=!archive.exists&&issuedPdfEvidence.state==='original-pdf-metadata-verified';
   const transferBlockers=[...blockers,...(hasDeliveryHistory&&!deliveredTransferEligible?['Original delivery is pending, uncertain or has conflicting records. Refresh after it resolves.']:[])];
   if(hasDeliveryHistory)blockers.push('Original WhatsApp reservation, outbox, send attempt or archive evidence exists. Do not replace automatically.');
   if(!legacyPaymentEligible||s!.paymentTerminal)blockers.push('Use the Transfer to Exhibition action to retain the original payment.');
   if(s!.saleDate!==today||s!.invoiceIssueDate!==today)blockers.push('Use the Transfer to Exhibition action for earlier sales in the open month.');
   invoiceReviews.push({transferBlockers,delivery,issuedPdfEvidence,saleId:sale.id,invoiceNo:s!.invoiceNo,invoiceVersion:version(sale),status:s!.status,issueDate:s!.invoiceIssueDate,saleDate:s!.saleDate,total:s!.total,paidAmount:s!.paidAmount,paymentMode:s!.paymentMode,gstPreserved:gstOk(s,s!.total),recordedWhatsAppEvidence:reservation.exists||outbox.exists||!attempts.empty||!linkedOutbox.empty||archive.exists,manualNeverDeliveredConfirmationRequired:true,blockers});
   const expected=new Map<string,number>(),actual=new Map<string,number>();
   for(const i of s!.items){const q=scaled(i.stockQuantity??(i.saleUnit==='piece'?null:i.quantity));if(!key(i.productId)||q===null||q<=0||expected.has(i.productId))fail(label+'Unsupported or ambiguous stock quantity.');expected.set(i.productId,q!);}
   for(const m of movements.docs){
    const a=m.data(),q=scaled(a.quantity);
    if(a.type!=='sales_out'||a.sourceType!=='pos_sale'||a.sourceId!==sale.id||a.channel!=='store'||a.referenceNo!==identity.invoiceNo||a.movementDate!==s!.saleDate||!key(a.batchId)||!key(a.productId)||q===null||q<=0||!expected.has(a.productId)||a.reversalOfMovementId||a.reversedAt)fail(label+'Unrecognized original deduction.');
    actual.set(a.productId,(actual.get(a.productId)??0)+q!);
    sourceTotal.set(a.batchId,(sourceTotal.get(a.batchId)??0)+q!);
    const [source,mirror,possible]=await Promise.all([
     tx.get(db.doc('inventoryBatches/'+a.batchId)),tx.get(db.doc('posStockBatches/'+a.batchId)),
     tx.get(db.collection('inventoryBatches').where('productId','==',a.productId).limit(101))
    ]);
    const b=source.data(),p=mirror.data();
    if(!lotOk(b,p,'store')||b!.productId!==a.productId||b!.batchNo!==a.batchNo||!version(m)||!version(source)||!version(mirror)||possible.size>100)fail(label+'Original Store batch or POS mirror does not match.');
    const cap=scaled(b!.quantityReceived)!,before=scaled(b!.remainingQty)!;
    if(before+sourceTotal.get(a.batchId)!>cap)fail(label+'Restoration would exceed original Store lot capacity.');
    const targets=[];
    for(const dest of possible.docs){
     const v=dest.data();
     if(v.warehouseId!=='exhibition'||v.warehouseType!=='exhibition'||(v.exhibitionId??'')!==scopedEventId||v.batchNo!==b!.batchNo||v.expiryDate!==b!.expiryDate||v.mfgDate!==b!.mfgDate)continue;
     const dm=await tx.get(db.doc('posStockBatches/'+dest.id));
     const available=scaled(v.remainingQty),hasBalance=available!==null&&available>=q!;
     const origin=await ancestry(db,tx,dest,source.id,s!.saleDate,s!.createdAt);
     const initialTransferVerified=await verifiedInitialTransfer(db,tx,dest,dm,origin);
     const lotIssues=lotIssueCodes(v,dm.data(),'exhibition',today,scopedEventId).filter(code=>!initialTransferVerified||code!=='inventory-last-movement-missing-initial-matches-mirror');
     const independentOpeningEvidence=!scopedEventId&&origin.kind==='independent-lot'?await independentOpeningLotEvidence(db,tx,dest,dm,master.get('channelIsolation.openingStockId'),b!.unitCost,s!.createdAt,s!.saleDate):null;
     const provenOpening=independentOpeningEvidence?.state==='verified-independent-opening-lot';
     const ready=lotOk(v,dm.data(),'exhibition',provenOpening||initialTransferVerified,scopedEventId);
     targets.push({lotIssues,initialTransferVerified,independentOpeningEvidence,mfgDate:v.mfgDate,expiryDate:v.expiryDate,receivedDate:v.receivedDate,batchId:dest.id,batchNo:v.batchNo,before:available===null?null:available/1e8,after:hasBalance?(available!-q!)/1e8:null,unitCost:validCost(v.unitCost)?v.unitCost:null,costDifference:validCost(v.unitCost)?(v.unitCost-b!.unitCost)*q!/1e8:null,mirrorMatches:ready,hasBalance,eligibleTransfer:ready&&hasBalance&&v.unitCost===b!.unitCost&&origin.kind==='linked-source-transfer',eligibleOpening:ready&&hasBalance&&v.unitCost===b!.unitCost&&provenOpening,origin:origin.kind,originReason:origin.reason,transferIds:origin.chain,version:version(dest),mirrorVersion:version(dm),ancestryVersions:origin.versions});
    }
    if(!targets.some(t=>t.eligibleTransfer))for(const target of targets)if(target.eligibleOpening)target.eligibleTransfer=true;
    const eligible=targets.filter(t=>t.eligibleTransfer);if(eligible.length===1)destDemand.set(eligible[0].batchId,(destDemand.get(eligible[0].batchId)??0)+q!);
    rows.push({saleId:sale.id,invoiceNo:s!.invoiceNo,saleDate:s!.saleDate,total:s!.total,paidAmount:s!.paidAmount,paymentMode:s!.paymentMode,invoiceVersion:version(sale),movementId:m.id,movementVersion:version(m),productId:a.productId,productName:a.productName,batchNo:b!.batchNo,expiryDate:b!.expiryDate,quantity:q!/1e8,source:{mfgDate:b!.mfgDate,expiryDate:b!.expiryDate,receivedDate:b!.receivedDate,batchId:source.id,lastMovementId:b!.lastMovementId,quantityReceived:b!.quantityReceived,before:b!.remainingQty,after:(before+q!)/1e8,unitCost:b!.unitCost,version:version(source),mirrorVersion:version(mirror)},targets});
   }
   if(expected.size!==actual.size||[...expected].some(([k,q])=>actual.get(k)!==q))fail(label+'Stock movement quantities do not match the invoice.');
  }
  const normalized=rows.map(r=>({...r,source:{...r.source,after:r.source.before+sourceTotal.get(r.source.batchId)!/1e8},targets:r.targets.map(t=>({...t,combinedAvailable:t.eligibleTransfer&&t.before!==null&&scaled(t.before)!>=(destDemand.get(t.batchId)??0),combinedAfter:t.eligibleTransfer&&t.before!==null?(scaled(t.before)!-(destDemand.get(t.batchId)??0))/1e8:null}))}));
  const allRowsHaveUniqueTransferredCandidate=normalized.every(r=>r.targets.filter(t=>t.eligibleTransfer&&t.combinedAvailable).length===1);
  const numbering={series:series,sequenceId,sequenceVersion:version(sequence),settingsVersion:version(settings),currentNumber:counter!.lastNumber,nextCandidate:candidate,numberReserved:false};
  return {today,event:{id:event.id,name:e!.eventName,version:version(event),...(scopedEventId?{stockScopeVersion:1}:{})},warehouseVersion:version(master),numbering,periodOpen,invoiceReviews,rows:normalized,requiresPhysicalBatchConfirmation:true,readOnly:true,allRowsHaveUniqueTransferredCandidate,allRecordsReadyForTransfer:periodOpen&&allRowsHaveUniqueTransferredCandidate&&invoiceReviews.every(i=>i.transferBlockers.length===0),allRecordsReadyForSeparateApproval:periodOpen&&allRowsHaveUniqueTransferredCandidate&&normalized.every(r=>r.targets.some(t=>t.eligibleTransfer&&t.combinedAvailable&&t.origin==='linked-source-transfer'))&&invoiceReviews.every(i=>i.blockers.length===0),reviewDigest:hash([uid,today,version(event),version(master),numbering,version(period),invoiceReviews,normalized])};
}
export const reviewExhibitionStockCorrection=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async req=>{
 const uid=req.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.doc('users/'+uid),d=req.data;
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Active management role required.');
 if(!exact(d,'eventId,invoices')||!key(d.eventId)||!Array.isArray(d.invoices)||d.invoices.length<1||d.invoices.length>10||new Set(d.invoices.map((x:any)=>x?.saleId)).size!==d.invoices.length||new Set(d.invoices.map((x:any)=>x?.invoiceNo)).size!==d.invoices.length||d.invoices.some((x:any)=>!exact(x,'invoiceNo,saleId')||!key(x.saleId)||typeof x.invoiceNo!=='string'||!x.invoiceNo.trim()||x.invoiceNo.length>120))throw new HttpsError('invalid-argument','Choose one to ten original invoices and an exhibition.');
 return db.runTransaction(tx=>buildExhibitionStockCorrectionReview(db,tx,uid,d),{readOnly:true});
});

