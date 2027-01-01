/** Fixed internal read plans. Never accept a collection, field mask, sort, query,
 * document path or Firestore expression from the caller. */
import {Timestamp,type Firestore,type Transaction,type Query,type DocumentData} from 'firebase-admin/firestore';
export type BiRecord={id:string;data:Record<string,any>};
export const sourceFields={
 sales:{date:'saleDate',fields:'invoiceNo saleDate status channel exhibitionId total subtotal paidAmount netBalanceDue balanceDue paymentMode paymentStatus paymentBreakdown creditNoteAmount lastCreditNoteId lastSalesReturnId lastReceiptId gstSnapshot items customerId sourceLeadId sourceLeadNo sourceLeadCampaignId sourceOrderId createdAt adjustedStock saleDateCorrectionId cancellationId stockFulfilmentStatus stockDeficitId stockShortageLines procurementShortfalls'},
 customerReceipts:{date:'receiptDate',fields:'receiptDate saleId customerId invoiceNo receiptNo amount paymentMode referenceNo referenceNoNormalized createdAt'},
 customerCreditNotes:{date:'returnDate',fields:'returnDate saleId invoiceNo productId productName unit quantity totalAmount taxableAmount taxAmount creditNoteNo createdAt'},
 purchaseInvoices:{date:'invoiceDate',fields:'invoiceDate purchaseNo supplierInvoiceNo supplierId status totalAmount taxableTotal cgstTotal sgstTotal igstTotal paidAmount purchaseReturnAmount items createdAt'},
 supplierPayments:{date:'paymentDate',fields:'paymentDate paymentNo purchaseInvoiceId purchaseNo supplierId amount paymentMode createdAt'},
 supplierDebitNotes:{date:'returnDate',fields:'returnDate debitNoteNo supplierId purchaseInvoiceId productName totalAmount taxableAmount taxAmount createdAt'},
 expenses:{date:'expenseDate',fields:'expenseDate expenseNo businessUnit exhibitionId exhibitionName category subcategory totalAmount taxableAmount gstAmount itcEligible itcAmount expenseNature ledgerAccountCode allocationType paidAmount outstandingAmount paymentMode paymentStatus reviewStatus counterExpenseDuplicateVoid cashierShiftId recordedFrom paymentSource staffExpenseRequestId status amountEntered gstRate createdAt updatedAt'},
 inventoryMovements:{date:'movementDate',fields:'movementDate type channel warehouseId warehouseType warehouseFrom warehouseTo exhibitionId batchId productId productName sku batchNo quantity unitCost sourceType sourceId sourceDocumentNo referenceNo originalInvoiceNo sourceTransferId relatedBatchId stockDirection editHistoryId reversalOfMovementId cancellationId goodsReceiptId purchaseInvoiceId supplierId createdAt'},
 inventoryBatches:{date:null,fields:'productId productName sku status batchNo warehouseId warehouseType warehouseName exhibitionId remainingQty quantityReceived unitCost expiryDate initialMovementId sourceBatchId sourceTransferId supplierId openingStockId openingStockEpochId stockLotKind purchaseInvoiceId goodsReceiptId'},
 posStockBatches:{date:null,fields:'productId status warehouseId warehouseType exhibitionId remainingQty expiryDate'},
 products:{date:null,fields:'name sku status purchaseCost piecesPerPack minimumStock minStock reorderLevel'},
 journalEntries:{date:'entryDate',fields:'entryDate reference entryNo lines totalDebit totalCredit createdAt'},
 customers:{date:null,fields:'status createdAt'}, // lookup exact customer ID only; no PII fields
 exhibitionEvents:{date:null,fields:'eventName city venue startDate endDate status dailySalesTarget'},
 cashierShifts:{date:'openedAt',timestamp:true,fields:'status eventId exhibitionId channel closingReconciliation.version closingReconciliation.observedCashPaise closingReconciliation.observedUpiPaise closingReconciliation.observedCardPaise closingReconciliation.variances closingReconciliation.bankSettlementVerified openingCash closingCash expectedCash variance openedAt closedAt reviewedAt'},
 dispatchOrders:{date:'createdAt',timestamp:true,fields:'saleId status trackingNumber courier rtoStatus rtoReceivedCondition rtoStockDisposition createdAt updatedAt shippingCharge'},
 customerStoreOrders:{date:'createdAt',timestamp:true,fields:'status payment.status payment.provider payment.method payment.verifiedAt saleId invoiceNo total courier trackingNumber procurementStatus procurementShortfalls createdAt updatedAt source'},
 whatsappBroadcastCampaigns:{date:'createdAt',numeric:true,fields:'templateName state count createdAt transport audienceKind'},
 leads:{date:'createdAt',timestamp:true,fields:'source leadNo stage callCount assignedToUid createdAt'},
 crmCallerStats:{date:'day',fields:'day staffUid version total hours updatedAt'},
} as const;
export type Source=keyof typeof sourceFields;
export type QueryBudget={limit:number;remaining:number;counts:Record<string,number>;queries:number;queryLimit:number;};
const PER_QUERY=1500;
const rows=(snapshot:{docs:readonly {id:string;data():DocumentData}[]})=>snapshot.docs.map(d=>({id:d.id,data:d.data()}));
const dayMs=(d:string)=>Date.parse(d+'T00:00:00+05:30');
export function reserveBiQueries(budget:QueryBudget,n:number,source:string){if(!Number.isSafeInteger(n)||n<1||budget.queries+n>budget.queryLimit)throw new CoverageLimit(source);budget.queries+=n;}
export class CoverageLimit extends Error{constructor(readonly source:string){super('Report exceeds its bounded source coverage. Choose a shorter period or narrower report.');}}
export type ReadPort={dated(source:Source,from:string,to:string):Promise<BiRecord[]>;all(source:Source):Promise<BiRecord[]>;linked(source:'inventoryMovements'|'customerReceipts'|'customerCreditNotes',field:'sourceId'|'saleId',ids:readonly string[]):Promise<BiRecord[]>;one(source:Source,id:string):Promise<BiRecord|null>;broadcastRecipients(campaignId:string):Promise<BiRecord[]>;warehouseMaster():Promise<Record<string,any>|undefined>};
function mask(source:Source):string[]{return sourceFields[source].fields.split(' ');}
export const validDocId=(id:unknown):id is string=>typeof id==='string'&&id.length>0&&id.length<=150&&!id.includes('/')&&id!=='.'&&id!=='..'&&!/^__.*__$/.test(id);
export function fixedReadPort(db:Firestore,tx:Transaction,budget:QueryBudget):ReadPort{
 const consume=(source:string,n:number)=>{budget.counts[source]=(budget.counts[source]??0)+n;budget.remaining-=n;if(budget.remaining<0)throw new CoverageLimit(source);};
 const read=async(source:string,q:Query)=>{if(budget.remaining<=0)throw new CoverageLimit(source);reserveBiQueries(budget,1,source);const cap=Math.min(PER_QUERY+1,budget.remaining);const snap=await tx.get(q.limit(cap));consume(source,Math.max(1,snap.size));if(snap.size>=cap)throw new CoverageLimit(source);return rows(snap);};
 const select=(source:Source)=>db.collection(source).select(...mask(source));
 return {
  async dated(source,from,to){const spec=sourceFields[source];if(!spec.date)throw Error('No period index for source');const left='timestamp'in spec?Timestamp.fromMillis(dayMs(from)):'numeric'in spec?dayMs(from):from;const right='timestamp'in spec?Timestamp.fromMillis(dayMs(to)+86400000):'numeric'in spec?dayMs(to)+86400000:to;return read(source,select(source).where(spec.date,'>=',left).where(spec.date,('timestamp'in spec||'numeric'in spec)?'<':'<=',right));},
  async all(source){return read(source,select(source));},
  async linked(source,field,ids){if((source==='inventoryMovements'&&field!=='sourceId')||(source!=='inventoryMovements'&&field!=='saleId'))throw Error('Unknown source relationship');const unique=[...new Set(ids)];if(unique.some(x=>!validDocId(x))||unique.length>1500)throw new CoverageLimit(source);const out:BiRecord[]=[];for(let i=0;i<unique.length;i+=30)out.push(...await read(source,select(source).where(field,'in',unique.slice(i,i+30))));return out;},
  async one(source,id){if(!validDocId(id))throw Error('Invalid record identity');if(budget.remaining<=0)throw new CoverageLimit(source);reserveBiQueries(budget,1,source);const [doc]=await tx.getAll(db.collection(source).doc(id),{fieldMask:mask(source)});consume(source,1);return doc.exists?{id:doc.id,data:doc.data()!}:null;},
  async broadcastRecipients(id){if(!/^[a-f0-9]{64}$/.test(id))throw Error('Invalid broadcast reference');return read('whatsappBroadcastRecipients',db.collection('whatsappBroadcastCampaigns').doc(id).collection('recipients').select('state','errorCode'));},
  async warehouseMaster(){if(budget.remaining<=0)throw new CoverageLimit('warehouseMaster');reserveBiQueries(budget,1,'warehouseMaster');const [d]=await tx.getAll(db.doc('businessSettings/warehouseLocations'),{fieldMask:['channelIsolation']});consume('warehouseMaster',1);return d.data();},
 };
}
