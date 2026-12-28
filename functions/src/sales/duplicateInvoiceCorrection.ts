import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {duplicateInvoiceCandidate} from './duplicateInvoiceMath.js';
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const rawHash=(x:string)=>createHash('sha256').update(x).digest('hex');
const version=(s:DocumentSnapshot)=>hash([s.id,s.updateTime?.seconds,s.updateTime?.nanoseconds]);
const stamp=FieldValue.serverTimestamp;
const id=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const day=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const target='EX-2026-27/000514';
function check(v:unknown,message:string):asserts v {if(!v)throw new HttpsError('failed-precondition',message);}
function invalid(v:unknown):asserts v {if(!v)throw new HttpsError('invalid-argument','Review the exact duplicate invoice and confirm the original was never distributed.');}
const blocked=['locked','isLocked','gstFiledAt','taxFiledAt','gstFiled','taxFiled','gstLocked','taxLocked','periodClosed','accountingLocked','eInvoiceId','irnNumber','irn','eInvoiceIrn','ewayBillNo','eWayBillNo','ewayBillNumber','cancelledAt','cancellationId','saleDateCorrectionId','lastEditHistoryId','lastReceiptId','lastSalesReturnId','lastCreditNoteId','creditNoteAmount','adjustedStock','sourceOrderId','sourcePaymentId','orderId','appOrderId','offlineQueueId','stockDeficitId','openingStockHistoricalReconciliationId','cashierShiftId','channelCorrectionId','duplicateLineCorrectionId','paymentTerminal'];
async function review(db:Firestore,tx:Transaction,snap:DocumentSnapshot,s:Record<string,any>){
 const p=duplicateInvoiceCandidate(s),d=day(),period=d.slice(0,7);
 check(p,'The original invoice no longer matches the confirmed one-bottle retry defect.');
 check(s.invoiceNo===target&&s.invoiceSequenceId==='exhibition_2026_27'&&s.invoiceSequenceNumber===514&&s.saleDate==='2026-12-27'&&s.invoiceIssueDate==='2026-12-27'&&s.saleDate.slice(0,7)===period&&s.createdAt instanceof Timestamp&&s.invoiceIssuedAt instanceof Timestamp&&s.createdAt.isEqual(s.invoiceIssuedAt)&&new Date(s.createdAt.toMillis()+19800000).toISOString().slice(0,10)===s.invoiceIssueDate,'Invoice identity, issue date or open-month scope changed.');
 check(!blocked.some(k=>Boolean(s[k]))&&!s.eInvoice?.irn&&!s.eWayBill?.number&&!s.stockShortageLines?.length&&(!s.stockFulfilmentStatus||s.stockFulfilmentStatus==='stock_fulfilled')&&s.source!=='customer_store_order','Locked, adjusted, unpaid, stock-pending or linked document. Finance review required.');
 const saleId=snap.id;const periodRef=db.doc('invoiceCorrectionPeriods/'+period);
 const [gate,exact,movements,byNumber,reservation,original,outboxes,attempts,dispatch,cancel,deletion,archive,...linked]=await Promise.all([
  tx.get(periodRef),tx.get(db.collection('sales').where('invoiceNo','==',target).limit(2)),
  tx.get(db.collection('inventoryMovements').where('sourceId','==',saleId).limit(2)),
  tx.get(db.collection('inventoryMovements').where('referenceNo','==',target).limit(2)),
  tx.get(db.doc('whatsappInvoiceOriginals/'+rawHash(target))),tx.get(db.doc('whatsappInvoiceOutbox/'+saleId)),
  tx.get(db.collection('whatsappInvoiceOutbox').where('saleId','==',saleId).limit(1)),tx.get(db.collection('whatsappInvoiceSendAttempts').where('saleId','==',saleId).limit(1)),
  tx.get(db.doc('dispatchOrders/'+saleId)),tx.get(db.doc('invoiceCancellationAudits/'+saleId)),tx.get(db.doc('salesDeletionAudits/'+saleId)),tx.get(db.doc('whatsappOriginalInvoiceDateArchives/'+saleId)),
  ...['customerReceipts','salesReturns','customerCreditNotes','salesReturnProgress','journalEntries','salesEditHistory'].flatMap(table=>['invoiceNo','saleId'].map(k=>tx.get(db.collection(table).where(k,'==',k==='invoiceNo'?target:saleId).limit(1)))),
  ...['reference','sourceId'].flatMap(k=>[target,saleId].map(value=>tx.get(db.collection('journalEntries').where(k,'==',value).limit(1))))
 ]);
 const g=gate.data();
 check(g?.period===period&&g.status==='open'&&g.accountingOpen===true&&g.taxOpen===true&&hex(g.auditId),'Owner must verify the open GST and accounting period.');
 const auditSnap=await tx.get(db.doc('invoiceCorrectionPeriodHistory/'+g.auditId)),a=auditSnap.data();
 check(a?.actor===g.updatedBy&&a?.after?.auditId===g.auditId&&a.after?.period===period&&a.after?.status==='open'&&a.after?.taxOpen===true&&a.after?.accountingOpen===true&&typeof a.reason==='string'&&a.reason.trim().length>=12,'Owner period evidence is missing.');
 check(exact.size===1&&exact.docs[0].id===saleId&&linked.every(x=>x.empty)&&!dispatch.exists&&!cancel.exists&&!deletion.exists,'Conflicting linked transaction or audit evidence.');
 check(!reservation.exists&&!original.exists&&outboxes.empty&&attempts.empty&&!archive.exists,'Original paper/PDF or WhatsApp issuance must be reviewed; no in-place repair.');
 check(movements.size===1&&byNumber.size===1&&movements.docs[0].id===byNumber.docs[0].id,'Expected exactly one committed stock deduction. No stock changes authorized.');
 const m=movements.docs[0],v=m.data();
 check(v.type==='sales_out'&&v.sourceType==='pos_sale'&&v.sourceId===saleId&&v.referenceNo===target&&v.sourceDocumentNo===target&&v.channel==='exhibition'&&v.productId===p.item.productId&&v.quantity===1&&v.batchNo==='272'&&id(v.batchId)&&v.movementDate===s.saleDate&&v.createdAt instanceof Timestamp&&v.createdAt.isEqual(s.createdAt)&&!v.reversedAt&&!v.reversalOfMovementId,'Original single-bottle stock deduction is not proven.');
 const [batch,mirror]=await Promise.all([tx.get(db.doc('inventoryBatches/'+v.batchId)),tx.get(db.doc('posStockBatches/'+v.batchId))]);
 const b=batch.data(),q=mirror.data();
 check(b&&q&&b.productId===v.productId&&q.productId===v.productId&&b.batchNo===v.batchNo&&q.batchNo===v.batchNo&&b.warehouseId==='exhibition'&&q.warehouseId==='exhibition'&&b.warehouseType==='exhibition'&&q.warehouseType==='exhibition'&&typeof b.remainingQty==='number'&&b.remainingQty>=0&&b.remainingQty===q.remainingQty&&b.status===q.status&&b.lastMovementId===q.lastMovementId,'Inventory and POS mirrors need review; no stock adjustment will be made.');
 const proof=hash([version(snap),version(gate),version(auditSnap),version(m),version(batch),version(mirror)]);
 return {version:version(snap),proof,periodAuditId:g.auditId,period,invoiceNo:target,product:String(p.item.productName),beforeQty:2,afterQty:1,total:750,paid:750,oldTax:p.oldTax,newTax:p.newTax,taxable:p.taxable,cgst:p.cgst,sgst:p.sgst,cost:400,batchNo:v.batchNo,movementId:m.id,stockChange:0,patch:{items:[p.item],gstSnapshot:p.gst}};
}
export async function duplicateInvoiceCorrection(db:Firestore,tx:Transaction,uid:string,actor:Record<string,any>,input:any,snap:DocumentSnapshot,s:Record<string,any>){
 if(actor?.status!=='active'||!['owner','super_admin'].includes(actor.role))throw new HttpsError('permission-denied','Owner or Super Admin required for this specific repair.');
 invalid(input.invoiceNo===target&&id(input.saleId)&&['duplicateReview','duplicateSave'].includes(input.action));
 if(input.action==='duplicateReview'){
  const {patch,movementId,...preview}=await review(db,tx,snap,s);return {...preview,readOnly:true};
 }
 invalid(hex(input.version)&&hex(input.proof)&&hex(input.periodAuditId)&&input.ownerAuthorized===true&&input.neverDistributedConfirmed===true&&typeof input.reason==='string'&&input.reason.trim().length>=12&&input.reason.length<=500&&!/[\x00-\x1f<>]/.test(input.reason));
 const key=hash(['one-invoice-duplicate-line',uid,snap.id,input.version]),digest=hash([uid,snap.id,input.invoiceNo,input.version,input.proof,input.periodAuditId,input.reason.trim(),true,true]);
 const receipt=db.doc('invoiceCorrectionReceipts/'+key),audit=db.doc('salesEditHistory/'+key);
 const [old,oldAudit]=await Promise.all([tx.get(receipt),tx.get(audit)]);
 const result={saved:true,invoiceNo:target,saleId:snap.id,receiptId:key,retainedPayment:750,retainedQuantity:1,stockChange:0};
 if(old.exists){check(old.get('digest')===digest&&old.get('uid')===uid&&s.duplicateLineCorrectionId===key&&oldAudit.get('correctionType')==='duplicate_retry_line_only'&&s.items?.length===1,'Conflicting or superseded correction.');return result;}
 check(!oldAudit.exists,'Correction audit already exists.');
 const p=await review(db,tx,snap,s);
 check(p.version===input.version&&p.proof===input.proof&&p.periodAuditId===input.periodAuditId,'Invoice or supporting evidence changed. Review again.');
 const patch={...p.patch,duplicateLineCorrectionId:key,lastEditHistoryId:key,updatedAt:stamp(),updatedBy:uid};
 tx.create(audit,{saleId:snap.id,invoiceNo:target,correctionType:'duplicate_retry_line_only',periodAuditId:p.periodAuditId,proof:p.proof,ownerAuthorized:true,neverDistributedConfirmed:true,reason:input.reason.trim(),before:{items:s.items,gstSnapshot:s.gstSnapshot,total:s.total,paidAmount:s.paidAmount},after:{items:p.patch.items,gstSnapshot:p.patch.gstSnapshot,total:s.total,paidAmount:s.paidAmount},stockMovementIds:[],retainedOriginalStockMovementIds:[p.movementId],createdAt:stamp(),createdBy:uid});
 tx.update(snap.ref,patch);
 tx.create(receipt,{...result,digest,uid,version:input.version,periodAuditId:p.periodAuditId,createdAt:stamp()});
 return result;
}
