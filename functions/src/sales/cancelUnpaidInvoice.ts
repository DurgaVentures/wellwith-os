import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type Firestore} from 'firebase-admin/firestore';
import {onCall,HttpsError} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v);
const requireState=(v:unknown,msg:string)=>{if(!v)throw new HttpsError('failed-precondition',msg);};
const today=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
const units=(n:unknown)=>{if(typeof n!=='number'||!Number.isFinite(n)||n<0||!Number.isSafeInteger(Math.round(n*1e8))||Math.round(n*1e8)/1e8!==n)throw new HttpsError('failed-precondition','Stock precision needs inventory review.');return Math.round(n*1e8);};
const date=(v:unknown):v is string=>typeof v==='string'&&/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
type Input={saleId:string;invoiceNo:string;reason:string;neverSupplied:true};
/** A narrowly permitted void, not a refund, write-off, tax adjustment, or deletion.
 * All linked-record checks and stock reversals are in a single server transaction. */
export async function executeInvoiceCancellation(db:Firestore,uid:string,input:unknown,day=today()){
 const d=input as Input;
 if(!id(uid)||!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='invoiceNo,neverSupplied,reason,saleId'||!id(d.saleId)||typeof d.invoiceNo!=='string'||!d.invoiceNo||d.invoiceNo.length>100||typeof d.reason!=='string'||d.reason.trim().length<12||d.reason.length>500||d.neverSupplied!==true)throw new HttpsError('invalid-argument','Give a specific reason and confirm no supply or payment occurred.');
 const saleRef=db.doc('sales/'+d.saleId),auditRef=db.doc('invoiceCancellationAudits/'+d.saleId),priorDelete=db.doc('salesDeletionAudits/'+d.saleId);
 return db.runTransaction(async tx=>{
  const [actor,snap,audit,deleted]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(saleRef),tx.get(auditRef),tx.get(priorDelete)]);
  if(actor.data()?.status!=='active'||actor.data()?.role!=='super_admin')throw new HttpsError('permission-denied','Super administrator required to cancel an issued invoice.');
  const s=snap.data();
  if(audit.exists){
   const a=audit.data();
   requireState(s?.status==='cancelled'&&s.invoiceNo===d.invoiceNo&&s.cancellationId===d.saleId&&a?.saleId===d.saleId&&a.invoiceNo===d.invoiceNo,'Cancellation records conflict. Contact accounting.');
   return {cancelled:true,alreadyCancelled:true,invoiceNo:d.invoiceNo};
  }
  requireState(s&&s.status==='completed'&&s.invoiceNo===d.invoiceNo&&!deleted.exists,'Open the original completed invoice.');
  if(!s)throw new HttpsError('not-found','Invoice not found.');
  requireState(['store','exhibition','b2b','online'].includes(s.channel)&&s.transactionChannel===s.channel,'This invoice needs accounting review.');
  requireState(!s.locked&&!s.isLocked&&!s.gstFiledAt&&!s.taxFiledAt&&!s.gstFiled&&!s.gstLocked&&!s.taxLocked&&!s.periodClosed&&!s.accountingLocked&&!s.eInvoiceId&&!s.irnNumber&&!s.irn&&!s.eInvoiceIrn&&!s.eInvoice?.irn&&!s.ewayBillNo&&!s.eWayBillNo&&!s.ewayBillNumber&&!s.eWayBill?.number&&!s.cancelledAt&&!s.lastEditHistoryId,'Locked, previously adjusted or e-invoiced documents require formal tax adjustment.');
  requireState(date(s.saleDate)&&date(s.invoiceIssueDate)&&date(day)&&s.saleDate.slice(0,7)===day.slice(0,7)&&s.invoiceIssueDate.slice(0,7)===day.slice(0,7)&&s.saleDate<=day&&s.invoiceIssueDate<=day,'Only the current, unfiled accounting and GST month may be cancelled here.');
  const period=(await tx.get(db.doc('invoiceCorrectionPeriods/'+day.slice(0,7)))).data();
  requireState(period?.period===day.slice(0,7)&&period.status==='open'&&period.accountingOpen===true&&period.taxOpen===true,'Owner must verify the current accounting and GST periods are open.');
  requireState(['credit','cod'].includes(String(s.paymentMode??'').toLowerCase())&&String(s.paymentStatus).toLowerCase()==='unpaid'&&s.paidAmount===0&&Number.isFinite(s.total)&&s.total>0&&s.balanceDue===s.total&&(s.netBalanceDue==null||s.netBalanceDue===s.total)&&!s.paymentBreakdown&&!s.paymentTerminal&&!s.lastReceiptId&&!s.lastCreditNoteId&&!s.lastSalesReturnId&&!s.creditNoteAmount,'Paid, partial, or adjusted invoices require the refund/credit-note workflow.');
  requireState(!s.sourceOrderId&&!s.sourcePaymentId&&!s.orderId&&!s.appOrderId&&s.source!=='customer_store_order'&&!s.sourceLeadId&&!s.sourceLeadCampaignId&&!s.adjustedStock&&s.stockFulfilmentStatus!=='shortage_pending'&&s.stockFulfilmentStatus!=='historical_fulfilled_at_opening'&&!s.openingStockHistoricalReconciliationId&&!s.stockShortageLines?.length,'Linked orders, CRM, shortages or adjusted stock require their own workflow.');
  const [duplicate,dispatch,movements,reservation,outbox,attempts,linkedOutbox,...linked]=await Promise.all([
   tx.get(db.collection('sales').where('invoiceNo','==',d.invoiceNo).limit(2)),
   tx.get(db.doc('dispatchOrders/'+d.saleId)),tx.get(db.collection('inventoryMovements').where('sourceId','==',d.saleId).limit(121)),
   tx.get(db.doc('whatsappInvoiceOriginals/'+hash(d.invoiceNo))),tx.get(db.doc('whatsappInvoiceOutbox/'+d.saleId)),tx.get(db.collection('whatsappInvoiceSendAttempts').where('saleId','==',d.saleId).limit(1)),tx.get(db.collection('whatsappInvoiceOutbox').where('saleId','==',d.saleId).limit(1)),
   ...['customerReceipts','salesReturns','customerCreditNotes','salesReturnProgress','journalEntries'].map(col=>tx.get(db.collection(col).where('saleId','==',d.saleId).limit(1)))
  ]);
  requireState(duplicate.size===1&&duplicate.docs[0].id===d.saleId&&!dispatch.exists&&!reservation.exists&&!outbox.exists&&attempts.empty&&linkedOutbox.empty&&linked.every(q=>q.empty),'Duplicate numbering, dispatch, sent invoice or financial history requires formal review.');
  requireState(movements.size>0&&movements.size<=120&&movements.docs.every(m=>m.data().type==='sales_out'),'Original stock movement history is not complete and unmodified.');
  const expected=new Map<string,number>(),actual=new Map<string,number>(),batches=new Set<string>();
  requireState(Array.isArray(s.items)&&s.items.length>0,'Original invoice items missing.');
  for(const item of s.items){
   const product=String(item.productId??''),qty=units(item.stockQuantity??(item.saleUnit==='piece'?NaN:item.quantity));
   requireState(id(product)&&qty>0,'Incomplete or invalid invoice stock quantity.');expected.set(product,(expected.get(product)??0)+qty);
  }
  const plans=[];
  for(const row of movements.docs){
   const m=row.data(),qty=units(m.quantity),batch=String(m.batchId??''),product=String(m.productId??'');
   requireState(m.sourceId===d.saleId&&m.sourceType==='pos_sale'&&m.referenceNo===d.invoiceNo&&id(batch)&&id(product)&&qty>0&&!batches.has(batch),'Original movement mismatch or repeated batch; review stock first.');
   batches.add(batch);actual.set(product,(actual.get(product)??0)+qty);
   const invRef=db.doc('inventoryBatches/'+batch),posRef=db.doc('posStockBatches/'+batch),revRef=db.doc('inventoryMovements/cancel_'+hash(d.saleId+':'+row.id));
   const [invDoc,posDoc,revDoc]=await Promise.all([tx.get(invRef),tx.get(posRef),tx.get(revRef)]);
   const inv=invDoc.data(),pos=posDoc.data();
   requireState(inv&&pos&&!revDoc.exists&&inv.productId===product&&pos.productId===product&&units(inv.remainingQty)===units(pos.remainingQty)&&['active','depleted','expired','sold_out'].includes(String(inv.status))&&['active','depleted','expired','sold_out'].includes(String(pos.status)),'Original batches or paired stock ledgers require review.');
   if(!inv||!pos)throw new HttpsError('failed-precondition','Original batch missing.');
   requireState(!Object.hasOwn(inv,'openingStockClosedId')&&!Object.hasOwn(pos,'openingStockClosedId'),'Original batch was closed during opening-stock cutover. Inventory review required before cancelling; nothing posted.');
   const n=units(inv.remainingQty)+qty,cost=Number(m.unitCost??inv.unitCost);
   requireState(Number.isSafeInteger(n)&&Number.isFinite(cost)&&cost>=0&&Number(inv.unitCost??cost)===Number(pos.unitCost??cost),'Stock cost or quantity requires review.');
   const status=inv.expiryDate&&String(inv.expiryDate)<day?'expired':'active';
   plans.push({m,row,inv,pos,invRef,posRef,revRef,n,qty,cost,status,batch,product});
  }
  requireState(expected.size===actual.size&&Array.from(expected).every(([k,v])=>actual.get(k)===v),'Invoice and stock movement quantities do not match.');
  const reversalIds=plans.map(p=>p.revRef.id);
  tx.create(auditRef,{saleId:d.saleId,invoiceNo:d.invoiceNo,reason:d.reason.trim(),neverSupplied:true,actor:uid,originalStatus:s.status,originalBalanceDue:s.balanceDue,originalNetBalanceDue:s.netBalanceDue??s.balanceDue,originalTotal:s.total,originalPaymentStatus:s.paymentStatus,originalSaleDate:s.saleDate,originalIssueDate:s.invoiceIssueDate,originalMovementIds:plans.map(p=>p.row.id),reversalMovementIds:reversalIds,createdAt:FieldValue.serverTimestamp()});
  for(const p of plans){
   const change={remainingQty:p.n/1e8,status:p.status,lastMovementId:p.revRef.id,updatedAt:FieldValue.serverTimestamp()};
   tx.update(p.invRef,{...change,updatedBy:uid,lastSaleId:p.inv.lastSaleId===d.saleId?'':String(p.inv.lastSaleId??'')});
   tx.update(p.posRef,{...change,lastSaleId:p.pos.lastSaleId===d.saleId?'':String(p.pos.lastSaleId??'')});
   tx.create(p.revRef,{type:'invoice_cancel_reversal',sourceType:'invoice_cancel',sourceId:d.saleId,referenceNo:d.invoiceNo,batchId:p.batch,productId:p.product,quantity:p.qty/1e8,unitCost:p.cost,movementDate:day,reversalOfMovementId:p.row.id,cancellationId:d.saleId,createdAt:FieldValue.serverTimestamp(),createdBy:uid,note:'Restoration of original batch for void invoice'});
  }
  tx.update(saleRef,{status:'cancelled',balanceDue:0,netBalanceDue:0,cancellationId:d.saleId,cancellationReason:d.reason.trim(),cancelledAt:FieldValue.serverTimestamp(),cancelledBy:uid,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
  return {cancelled:true,alreadyCancelled:false,invoiceNo:d.invoiceNo};
 });
}
export const cancelUnpaidInvoice=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to cancel an invoice.');
 return executeInvoiceCancellation(getFirestore(),req.auth.uid,req.data);
});
