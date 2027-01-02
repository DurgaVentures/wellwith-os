import {buildReport,normalizeSale} from '../reporting/salesAnalyticsMetrics.js';
import {monthlyAccountingClose,indiaBusinessDate} from '../reporting/monthlyAccountingClose.js';
import {buildOperationalEntries,buildReconciliationIssues,buildPaymentAudit} from '../reporting/operationalJournal.js';
import {buildMonthlySoldGoods,januaryGoodsInputs} from '../reporting/monthlySoldGoods.js';
import {directPaidParts} from '../pos/closingPayments.js';
import {counterExpenseDuplicateVoid} from '../expenses/counterExpenseDuplicateVoid.js';
import {broadcastResultCounts,type RecipientRecord,type DeliveryState} from '../whatsapp/exhibitionBroadcastModel.js';
import {isWhatsAppLead} from '../crm/crmReportingModel.js';
import type {BiInput} from './biContract.js';
import {validDocId,type BiRecord,type ReadPort,type Source} from './biReadPort.js';

const text=(v:unknown)=>typeof v==='string'?v:'';
const keysafe=(v:unknown):string=>typeof v==='string'&&/^[a-zA-Z0-9_.:-]{1,150}$/.test(v)?v:'unknown';
const paise=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&Number.isSafeInteger(Math.round(v*100))&&Math.abs(v*100-Math.round(v*100))<1e-5?Math.round(v*100):null;
const safeAdd=(a:number,b:number)=>{const sum=a+b;if(!Number.isSafeInteger(sum))throw Error('Report amount exceeds safe precision');return sum;};
const sumMoney=(a:unknown[])=>{let known=0,n=0;for(const v of a){const p=paise(v);if(p!==null){known++;n=safeAdd(n,p);}}return {amountPaise:known===a.length?n:null,knownSubsetPaise:n,known,records:a.length};};
const count=(rows:BiRecord[],field:string,allowed:readonly string[])=>Object.fromEntries([...allowed,'unknown'].map(v=>[v,rows.filter(r=>v==='unknown'?!allowed.includes(text(r.data[field])):r.data[field]===v).length]));
const unique=(rows:BiRecord[])=>[...new Map(rows.map(r=>[r.id,r])).values()];
const completed=(rows:BiRecord[])=>rows.filter(r=>r.data.status==='completed');
const inPeriod=(d:unknown,i:BiInput)=>typeof d==='string'&&d>=i.from&&d<=i.to;
const publicLabel=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&!/\d{8,}|@|https?:|[\r\n<>]/i.test(v)?v.trim().slice(0,80):'Unlabelled';
const statuses=['completed','cancelled','canceled','void','held','draft'] as const;
const qty=(v:unknown):number|null=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1e12?v:null;
const metadata={currency:'INR',amountUnit:'paise',periodBasis:'IST business dates; current snapshots are not historical inventory balances'};
export type View={state:'complete'|'provisional'|'unavailable';data:unknown;warnings:string[];};
const view=(data:unknown,warnings:string[]=[],state:View['state']=warnings.length?'provisional':'complete'):View=>({state,data,warnings});
const periodSales=(p:ReadPort,i:BiInput)=>p.dated('sales',i.from,i.to);
const saleWarnings=(raw:BiRecord[])=>{
 const invoices=completed(raw).map(r=>r.data.invoiceNo);const duplicate=invoices.filter((x,n)=>!x||invoices.indexOf(x)!==n).length;
 return duplicate?['Missing or duplicate invoice numbers exist in this period; do not treat record counts as unique legal invoices.']:[];
};
function salesView(raw:BiRecord[],i:BiInput){
 const report=buildReport(raw.map(x=>normalizeSale(x.id,x.data)),{},{...i,channel:"all"});
 const money=(v:{amount:number;known:number})=>({knownSubsetPaise:Math.round(v.amount*100),amountPaise:v.known===report.count?Math.round(v.amount*100):null,records:report.count,known:v.known});
 // buildReport converts moneyStat/channels/products to rupees, but days remain
 // integer paise for trendRows. Never multiply day bucket amounts again.
 const dayTotal=report.days.reduce((n,r)=>safeAdd(n,r.amount),0);
 if(dayTotal!==Math.round(report.gross.amount*100)||report.days.reduce((n,r)=>n+r.count,0)!==report.count||report.days.reduce((n,r)=>n+r.unknown,0)!==report.count-report.gross.known)throw Error('Daily sales totals do not reconcile to the report gross.');

 return view({completedRecordCount:report.count,cancelledRecordCount:report.cancelled,otherStatusCount:report.otherStatus,grossBilled:money(report.gross),creditsOnInvoices:money(report.credit),billedAfterRecordedCredits:money(report.afterCredit),recordedPaid:money(report.paid),recordedDue:money(report.due),taxExclusiveWithoutCredits:money(report.taxExclusive),gstWithoutCredits:money(report.tax),averageGrossPaise:report.gross.known===report.count&&report.average!==null?Math.round(report.average*100):null,
  channels:report.channels.map(r=>({channel:['store','exhibition','b2b','online'].includes(r.label)?r.label:'other',grossPaise:r.unknown?null:Math.round(r.amount*100),knownSubsetPaise:Math.round(r.amount*100),records:r.count,unknownAmounts:r.unknown})),
  byDate:report.days.map(r=>({date:r.key,grossPaise:r.unknown?null:r.amount,records:r.count,unknownAmounts:r.unknown})),
  products:report.products.slice(0,100).map(r=>({product:publicLabel(r.label),saleUnit:r.unit,quantity:r.units,grossPaise:r.unknown?null:Math.round(r.amount*100),unknownAmounts:r.unknown})),productsTruncated:report.products.length>100,
  historicalProductMasterCostCoverage:{savedCostRecords:report.savedCostCount,missingCostRecords:report.unknownCostCount,currentEstimateRecords:report.currentEstimateCount},basis:'completed sales by invoice saleDate; invoice credits may be posted later; recorded paid is not bank settlement'},[...saleWarnings(raw),...(report.unknownUnits||report.unknownLineAmounts||report.unknownCostCount?['Some product quantities, values or frozen product-master cost snapshots are incomplete. Product-master cost is not actual COGS.']:[]),...(report.gross.known!==report.count||report.credit.known!==report.count||report.paid.known!==report.count||report.due.known!==report.count?['One or more invoice totals, credits or payment balances are not verified.']:[])]);
}
async function getRefs(p:ReadPort,source:Source,ids:unknown[],existing:BiRecord[]=[]){
 const out=[...existing];const found=new Set(out.map(r=>r.id));for(const id of new Set(ids)){if(!validDocId(id)||found.has(id))continue;const r=await p.one(source,id);found.add(id);if(r)out.push(r);}return out;
}
async function accounting(p:ReadPort,i:BiInput,sales:BiRecord[]):Promise<View>{
 // The existing operational projection is shared with Books. Read date-bounded
 // source rows and exact linked references; never infer whole-history liability totals.
 const receipts=await p.dated('customerReceipts',i.from,i.to),creditNotes=await p.dated('customerCreditNotes',i.from,i.to);
 const purchases=await p.dated('purchaseInvoices',i.from,i.to),supplierPayments=await p.dated('supplierPayments',i.from,i.to),debitNotes=await p.dated('supplierDebitNotes',i.from,i.to),expenses=await p.dated('expenses',i.from,i.to),manual=await p.dated('journalEntries',i.from,i.to);
 const movements=unique([...await p.dated('inventoryMovements',i.from,i.to),...await p.linked('inventoryMovements','sourceId',sales.map(r=>r.id))]);
 const linkedSales=await getRefs(p,'sales',[...receipts.map(r=>r.data.saleId),...creditNotes.map(r=>r.data.saleId),...movements.filter(r=>['sales_out','invoice_cancel_reversal'].includes(r.data.type)||r.data.sourceType==='pos_invoice_edit').map(r=>r.data.sourceId)],sales);
 const batches=await getRefs(p,'inventoryBatches',movements.map(r=>r.data.batchId));
 const historyReceipts=unique([...receipts,...await p.linked('customerReceipts','saleId',linkedSales.map(r=>r.id))]).filter(r=>typeof r.data.receiptDate==='string'&&r.data.receiptDate<=i.to);
 const historyCredits=unique([...creditNotes,...await p.linked('customerCreditNotes','saleId',linkedSales.map(r=>r.id))]).filter(r=>typeof r.data.returnDate==='string'&&r.data.returnDate<=i.to);
 const unverifiedStatusCount=linkedSales.filter(r=>!statuses.includes(r.data.status)).length;
 const source={sales:linkedSales.filter(r=>statuses.includes(r.data.status)),receipts:historyReceipts,creditNotes:historyCredits,purchases,supplierPayments,debitNotes,expenses,movements,batches};
 const built=buildOperationalEntries(source);
 const entries=[...built.entries,...manual.map(r=>({id:'manual-'+r.id,date:r.data.entryDate,reference:r.data.reference??r.id,source:'Manual journal',lines:Array.isArray(r.data.lines)?r.data.lines:[]}))].filter(e=>inPeriod(e.date,i));
 const report=monthlyAccountingClose(entries,i.from.slice(0,7),i.to);
 const movementEntries=new Set(built.entries.filter(e=>inPeriod(e.date,i)&&e.id.startsWith('movement-')).map(e=>e.id.slice(9)));
 const bySale=new Map(linkedSales.map(r=>[r.id,r.data])),byBatch=new Map(batches.map(r=>[r.id,r.data]));
 // Count exact-stock cost coverage independently of journal balance. Balanced
 // journal is not proof of a full stock allocation or known historical unit cost.
 const relevant=completed(sales),missing=new Set<string>();
 for(const s of relevant){
  const expected=new Map<string,number>();let ok=Array.isArray(s.data.items)&&s.data.items.length>0;
  for(const l of s.data.items??[]){const q=qty(l.stockQuantity);const key=text(l.productId);if(q===null||q===0||!key){ok=false;break;}expected.set(key,(expected.get(key)??0)+q);}
  const moves=movements.filter(m=>m.data.sourceId===s.id&&m.data.type==='sales_out');
  const actual=new Map<string,number>();for(const m of moves){const d=m.data,q=qty(d.quantity),b=byBatch.get(text(d.batchId));if(!q||!expected.has(text(d.productId))||!b||b.productId!==d.productId||d.referenceNo!==s.data.invoiceNo||d.sourceType!=='pos_sale'||!paise(d.unitCost)||!movementEntries.has(m.id)){ok=false;break;}actual.set(d.productId,(actual.get(d.productId)??0)+q);}
  if(!ok||s.data.adjustedStock||s.data.stockDeficitId||s.data.stockFulfilmentStatus==='shortage_pending'||s.data.stockShortageLines?.length||s.data.procurementShortfalls?.length||[...expected].some(([k,q])=>Math.abs(q-(actual.get(k)??0))>1e-7))missing.add(s.id);
 }
 // Product-level net profitability only for fully matched, non-adjusted cost
 // movements; returns or corrections are separately identified, not guessed.
 type ProductCost={productId:string;label:string;netBilledPaise:number;costPaise:number;unknown:boolean};
 const productCosts=new Map<string,ProductCost>();
 const product=(id:string,name:unknown)=>{const r=productCosts.get(id)??{productId:keysafe(id),label:publicLabel(name),netBilledPaise:0,costPaise:0,unknown:false};productCosts.set(id,r);return r;};
 for(const r of relevant)for(const l of r.data.items??[]){const id=text(l.productId);if(!id)continue;const g=product(id,l.productName),base=paise(l.gstSnapshot?.taxableValue),gross=paise(l.lineTotal),tax=paise(l.gstSnapshot?.totalTax);if(base===null||gross===null||tax===null||base+tax!==gross||missing.has(r.id)||r.data.creditNoteAmount>0)g.unknown=true;else g.netBilledPaise=safeAdd(g.netBilledPaise,base);}
 for(const m of movements){const d=m.data,s=bySale.get(text(d.sourceId));if(!s||s.status!=='completed'||!inPeriod(s.saleDate,i)||d.type!=='sales_out')continue;const id=text(d.productId);if(!id)continue;const g=product(id,d.productName),v=built.entries.find(e=>e.id==='movement-'+m.id)?.lines.find(l=>l.accountCode==='5000');const c=paise(v?.debit);if(c===null||missing.has(text(d.sourceId)))g.unknown=true;else g.costPaise=safeAdd(g.costPaise,c);}
 for(const r of creditNotes){const id=text(r.data.productId);if(id)product(id,r.data.productName).unknown=true;}
 const rec=buildReconciliationIssues(source);
 const productMargins=[...productCosts.values()].slice(0,100).map(x=>({productId:x.productId,label:x.label,taxExclusiveRecordedPaise:x.unknown?null:x.netBilledPaise,bookedCogsPaise:x.unknown?null:x.costPaise,recordedGrossProfitPaise:x.unknown?null:x.netBilledPaise-x.costPaise}));
 // Existing monthly goods/collections projection, not payment allocation by guess.
 const goods=i.from.endsWith('-01')?buildMonthlySoldGoods(januaryGoodsInputs({sales:linkedSales,receipts:historyReceipts,creditNotes:historyCredits,purchases,supplierPayments}),[],i.from.slice(0,7),i.to,report.cogsPaise,new Map(report.costBySale.map(x=>[x.reference,x.paise])),directPaidParts):null;
 const uncertain=unverifiedStatusCount>0||missing.size>0||report.missingCosts.length>0||report.excludedCount>0||built.warnings.length>0||rec.some(x=>x.severity==='error');
 return view({netRevenuePaise:report.netRevenuePaise,bookedCogsPaise:report.cogsPaise,bookedGrossProfitPaise:report.grossProfitPaise,recordedGrossProfitPaise:uncertain||!report.hasActivity?null:report.grossProfitPaise,recordedOperatingExpensesPaise:report.operatingExpensesPaise,otherRecordedIncomePaise:report.otherIncomePaise,provisionalRecordedProfitPaise:report.recordedProfitPaise,verifiedNetProfitPaise:null,unverifiedStatusCount,missingAllocationCount:missing.size,missingJournalCostCount:report.missingCosts.length,journalEntries:report.selectedCount,journalEntriesExcluded:report.excludedCount,sourceWarnings:built.warnings.length,reconciliationCounts:{errors:rec.filter(x=>x.severity==='error').length,warnings:rec.filter(x=>x.severity==='warning').length},productMargins,productMarginsTruncated:productCosts.size>100,goods:goods?{directPaidPaise:goods.directPaidPaise,receiptsPaidPaise:goods.receiptsPaidPaise,recordedCollectionsPaise:goods.recordedCollectionsPaise,collectionHeld:goods.collectionHeld,unmatchedCredits:goods.unmatchedCredits,receivableEstimatePaise:goods.receivableEstimatePaise,supplierPaidCostAllocation:null}:null,profitBasis:'Books journal projection; excludes unrecorded charges, tax adjustments and bank/courier settlement; actual provenance review not completed'},['Financial close is provisional even when balanced. Supplier-paid lot attribution requires full opening/transfer/purchase evidence and is not estimated.',...(uncertain?['Some batch cost allocations, journal rows or reconciliations need review. Booked amounts are not fully verified profit.']:[])],'provisional');
}
async function expenseReport(p:ReadPort,i:BiInput){
 const all=await p.dated('expenses',i.from,i.to),rows=all.filter(r=>!counterExpenseDuplicateVoid(r.data)),operating=rows.filter(r=>r.data.expenseNature!=='capital'),capital=rows.filter(r=>r.data.expenseNature==='capital');
 return view({records:rows.length,auditedDuplicateVoids:all.length-rows.length,recordedCost:sumMoney(operating.map(r=>r.data.totalAmount)),capitalOutlays:sumMoney(capital.map(r=>r.data.totalAmount)),recordedPaid:sumMoney(rows.map(r=>r.data.paidAmount)),recordedOutstanding:sumMoney(rows.map(r=>r.data.outstandingAmount)),byBusinessUnit:['store','exhibition','online','b2b','general','other'].map(unit=>({unit,...sumMoney(rows.filter(r=>unit==='other'?!['store','exhibition','online','b2b','general'].includes(r.data.businessUnit):r.data.businessUnit===unit).map(r=>r.data.totalAmount))})),reviewStatus:count(rows,'reviewStatus',['approved','rejected','pending','legacy_unreviewed']),basis:'recorded valid non-void expenses; not bank settlement'},['Unreviewed entries and incomplete paid/outstanding data are not declarations of final audited expenses.'],'provisional');
}
async function inventoryReport(p:ReadPort,i:BiInput,now:number){
 const snapshotDate=indiaBusinessDate(now);
 const inv=await p.all('inventoryBatches'),pos=await p.all('posStockBatches'),products=await p.all('products'),moves=await p.dated('inventoryMovements',i.from,i.to),byPos=new Map(pos.map(r=>[r.id,r.data])),productById=new Map(products.map(r=>[r.id,r.data]));let mismatch=0,invalidQty=0,expiredUnits=0;const groups=new Map<string,{warehouse:string;eventId:string|null;availableUnits:number;unknownCostUnits:number;bookedStockCostPaise:number;lots:number;expiredUnits:number}>();
 const pRows=new Map<string,{productId:string;label:string;availableUnits:number;expiredUnits:number}>();
 for(const r of inv){const d=r.data,q=qty(d.remainingQty),peer=byPos.get(r.id);if(q===null){invalidQty++;continue;}if(!peer||peer.productId!==d.productId||String(peer.warehouseId??'')!==String(d.warehouseId??'')||String(peer.exhibitionId??'')!==String(d.exhibitionId??'')||qty(peer.remainingQty)===null||Math.abs(qty(peer.remainingQty)!-q)>1e-8||peer.status!==d.status)mismatch++;if(!q)continue;
  const w=['store','online','exhibition','b2b','warehouse'].includes(d.warehouseId)?d.warehouseId:'unassigned',event=w==='exhibition'&&validDocId(d.exhibitionId)?d.exhibitionId:null,key=w+'|'+(event??''),g=groups.get(key)??{warehouse:w,eventId:event,availableUnits:0,unknownCostUnits:0,bookedStockCostPaise:0,lots:0,expiredUnits:0};groups.set(key,g);
  const id=text(d.productId),pr=pRows.get(id)??{productId:keysafe(id),label:publicLabel(productById.get(id)?.name??d.productName),availableUnits:0,expiredUnits:0};pRows.set(id,pr);
  g.lots++;if(d.status==='expired'||typeof d.expiryDate==='string'&&d.expiryDate<snapshotDate){g.expiredUnits+=q;expiredUnits+=q;pr.expiredUnits+=q;continue;}if(d.status!=='active')continue;g.availableUnits+=q;pr.availableUnits+=q;const cost=paise(d.unitCost);if(cost===null||cost<=0)g.unknownCostUnits+=q;else{const v=Math.round(q*cost);g.bookedStockCostPaise=safeAdd(g.bookedStockCostPaise,v);}
 }
 mismatch+=pos.filter(r=>!inv.some(b=>b.id===r.id)).length;
 const moveTypes=['sales_out','warehouse_transfer_in','warehouse_transfer_out','purchase_inward','opening_stock_inward','customer_return_in','customer_return_quarantine','supplier_return','manual_issue','physical_count_adjustment','invoice_cancel_reversal'];
 return view({snapshotDate,lotCount:inv.length,projectionMismatchCount:mismatch,invalidQtyCount:invalidQty,expiredUnits,locations:[...groups.values()],products:[...pRows.values()].slice(0,100),productsTruncated:pRows.size>100,movements:count(moves,'type',moveTypes),basis:'current inventoryBatches; posStockBatches is cross-check, never added; only active nonexpired stock considered available'},mismatch||invalidQty?['Inventory/POS projections differ or quantity is incomplete. Reconcile before replenishment.']:[]);
}
async function whatsapp(p:ReadPort,i:BiInput){
 const all=await p.dated('whatsappBroadcastCampaigns',i.from,i.to),rows=i.campaignId?all.filter(r=>r.id===i.campaignId):all;
 if(rows.length>30)return view({campaigns:null,records:rows.length},['More than 30 campaigns in this range. Choose one campaign or shorten range.'],'unavailable');
 const out=[];
 for(const r of rows){const rec=await p.broadcastRecipients(r.id),states=['queued','held','sending','accepted','sent','delivered','read','failed','undeliverable','invalid_number','confirmed_no_account','uncertain'],valid=rec.filter(x=>states.includes(x.data.state)),counts=broadcastResultCounts(valid.map(x=>({state:x.data.state as DeliveryState}) as RecipientRecord));
  out.push({campaignId:r.id,template:publicLabel(r.data.templateName),declaredRecipients:Number.isSafeInteger(r.data.count)?r.data.count:null,observedRecipients:rec.length,counts,unknownStateCount:rec.length-valid.length,complete:rec.length===r.data.count&&rec.length===valid.length});
 }
 return view({campaigns:out,basis:'latest verified recipient provider states; delivered/read are separate states; no app installation or order attribution inferred'},out.some(x=>!x.complete)?['Mismatch between declared recipients and recorded states.']:[]);
}
async function orders(p:ReadPort,i:BiInput){
 const order=await p.dated('customerStoreOrders',i.from,i.to),dispatch=await p.dated('dispatchOrders',i.from,i.to),sales=await periodSales(p,i);
 const verified=order.filter(r=>r.data.payment?.status==='captured'&&r.data.payment?.provider==='razorpay'&&r.data.payment?.verifiedAt);
 const bound=verified.filter(r=>sales.some(s=>s.id===r.data.saleId&&s.data.sourceOrderId===r.id&&s.data.status==='completed'));
 const orderStatus=['payment_pending','paid_pending_stock_check','cod_pending_stock_check','accepted','ready_for_fulfilment','packed','dispatched','delivered','returned','cancelled','rejected'];
 return view({orderRecordCount:order.length,orderStatus:count(order,'status',orderStatus),paidCapturedOrders:verified.length,invoiceLinkedWithinPeriod:bound.length,unlinkedOrOtherPeriodCaptured:verified.length-bound.length,grossOrders:sumMoney(order.map(r=>r.data.total)),verifiedCapturedValue:sumMoney(verified.map(r=>r.data.total)),dispatchRecords:dispatch.length,dispatchStatus:count(dispatch,'status',['pending','packed','dispatched','in_transit','delivered','returned','cancelled']),dispatchMissingTracking:dispatch.filter(r=>['dispatched','in_transit','delivered','returned'].includes(r.data.status)&&!text(r.data.trackingNumber)).length,rtoStages:count(dispatch.filter(r=>r.data.status==='returned'),'rtoStatus',['not_started','received','inspected','closed']),rtoMissingDisposition:dispatch.filter(r=>r.data.status==='returned'&&['received','inspected','closed'].includes(r.data.rtoStatus)&&!text(r.data.rtoStockDisposition)).length,basis:'order and dispatch creation cohorts; latest status, not status transition date; captured gateway payment is not bank settlement'},['No independently verified bank statement, payout or RTO cash remittance in these records.'],'provisional');
}
async function customer(p:ReadPort,i:BiInput){
 const customer=await p.one('customers',i.customerId!);if(!customer)return view(null,['Customer record not found.'],'unavailable');
 const all=await periodSales(p,i),raw=all.filter(r=>r.data.customerId===customer.id);
 const report=salesView(raw,i);return view({customerId:customer.id,status:['active','inactive'].includes(customer.data.status)?customer.data.status:'unknown',...report.data as object},report.warnings,report.state);
}
async function exhibition(p:ReadPort,i:BiInput){
 const all=await p.all('exhibitionEvents'),sales=(await periodSales(p,i)).filter(r=>r.data.channel==='exhibition'),expenses=(await p.dated('expenses',i.from,i.to)).filter(r=>r.data.businessUnit==='exhibition'&&!counterExpenseDuplicateVoid(r.data));
 const events=all.filter(e=>(!i.eventId||e.id===i.eventId)&&(e.data.startDate<=i.to&&e.data.endDate>=i.from||sales.some(s=>s.data.exhibitionId===e.id)||expenses.some(s=>s.data.exhibitionId===e.id)));
 // Scope profitability to exact event IDs and the invoice cohort. Recognize
 // only complete matching batch evidence; hold returns/corrections/shortages
 // until the full event close is reconciled. Never allocate shared expenses.
 const scoped=completed(sales).filter(s=>events.some(e=>e.id===s.data.exhibitionId)),movements=await p.linked('inventoryMovements','sourceId',scoped.map(s=>s.id)),batches=await getRefs(p,'inventoryBatches',movements.map(r=>r.data.batchId)),byBatch=new Map(batches.map(r=>[r.id,r.data]));
 const summaries=[];
 for(const e of events){
  const evSales=completed(sales.filter(s=>s.data.exhibitionId===e.id)),evExpenses=expenses.filter(s=>s.data.exhibitionId===e.id);
  let revenue=0,cost=0,unknown=0;
  for(const s of evSales){
   const d=s.data,g=paise(d.total),net=paise(d.gstSnapshot?.taxableValue),tax=paise(d.gstSnapshot?.totalTax),expected=new Map<string,number>();
   let ok=g!==null&&net!==null&&tax!==null&&net+tax===g&&d.gstSnapshot?.calculation==='inclusive'&&(d.creditNoteAmount===undefined||d.creditNoteAmount===0)&&!d.lastCreditNoteId&&!d.lastSalesReturnId&&!d.adjustedStock&&!d.saleDateCorrectionId&&!d.stockDeficitId&&!d.stockShortageLines?.length&&!d.procurementShortfalls?.length&&d.stockFulfilmentStatus!=='shortage_pending'&&Array.isArray(d.items)&&d.items.length>0;
   for(const l of Array.isArray(d.items)?d.items:[]){const id=text(l.productId),q=qty(l.stockQuantity);if(!id||q===null||q<=0){ok=false;continue;}expected.set(id,(expected.get(id)??0)+q);}
   const matched=movements.filter(m=>m.data.sourceId===s.id&&m.data.type==='sales_out'),actual=new Map<string,number>();let batchCost=0;
   for(const m of matched){const v=m.data,q=qty(v.quantity),b=byBatch.get(text(v.batchId)),u=paise(v.unitCost);if(!q||u===null||u<=0||v.sourceType!=='pos_sale'||v.referenceNo!==d.invoiceNo||!b||b.productId!==v.productId||b.exhibitionId!==e.id||b.warehouseId!=='exhibition'||v.exhibitionId!==undefined&&v.exhibitionId!==e.id||!expected.has(text(v.productId))){ok=false;continue;}actual.set(v.productId,(actual.get(v.productId)??0)+q);batchCost=safeAdd(batchCost,Math.round(q*u));}
   if(!ok||[...expected].some(([id,q])=>Math.abs((actual.get(id)??0)-q)>1e-7)){unknown++;continue;}
   revenue=safeAdd(revenue,net!);cost=safeAdd(cost,batchCost);
  }
  const projected=buildOperationalEntries({sales:[],receipts:[],creditNotes:[],purchases:[],supplierPayments:[],debitNotes:[],expenses:evExpenses,movements:[],batches:[]});
  let operating=0;for(const row of projected.entries)for(const l of row.lines)if(l.accountType==='Expense')operating=safeAdd(operating,Math.round((l.debit-l.credit)*100));
  const complete=i.from>='2027-01-01'&&unknown===0&&projected.warnings.length===0&&evExpenses.every(r=>paise(r.data.totalAmount)!==null);
  summaries.push({eventId:e.id,eventName:publicLabel(e.data.eventName),city:publicLabel(e.data.city),status:['active','planned','closing','completed','closed','cancelled'].includes(e.data.status)?e.data.status:'unknown',startDate:text(e.data.startDate),endDate:text(e.data.endDate),targetPaise:paise(e.data.dailySalesTarget),completedRecordCount:evSales.length,grossBilled:sumMoney(evSales.map(s=>s.data.total)),recordedExpenses:sumMoney(evExpenses.map(s=>s.data.totalAmount)),costCoverageHeldInvoices:unknown,eventTaxExclusiveRevenuePaise:complete?revenue:null,eventRecordedBatchCogsPaise:complete?cost:null,eventRecordedGrossProfitPaise:complete?revenue-cost:null,recordedDirectOperatingExpensesPaise:complete?operating:null,provisionalEventContributionPaise:complete?revenue-cost-operating:null,eventFinalNetProfitPaise:null});
 }
 return view({events:summaries,legacyUnassignedBills:sales.filter(r=>!all.some(e=>e.id===r.data.exhibitionId)).length,legacyUnassignedExpenses:expenses.filter(r=>!all.some(e=>e.id===r.data.exhibitionId)).length,basis:'exact event IDs, invoice cohort with complete batch allocations; no retrospective ledger reconstruction, return allocation or shared expense allocation inferred'},['Event contribution is provisional and is withheld for unverified costs, credit notes, corrections or shortages. Final net profit includes reconciled shared costs and complete event close.'],'provisional');
}
async function payments(p:ReadPort,i:BiInput){
 const sales=await periodSales(p,i),receipts=await p.dated('customerReceipts',i.from,i.to),allReceipts=unique([...receipts,...await p.linked('customerReceipts','saleId',sales.map(s=>s.id))]);
 const r=buildPaymentAudit({sales,receipts:allReceipts}),auditCounts={errors:r.issues.filter(x=>x.severity==='error').length,warnings:r.issues.filter(x=>x.severity==='warning').length};
 const shifts=await p.dated('cashierShifts',i.from,i.to);const drawerCounts={records:shifts.length,reviewed:shifts.filter(s=>s.data.status==='reviewed').length,open:shifts.filter(s=>s.data.status==='open').length,varianceReview:shifts.filter(s=>Object.values(s.data.closingReconciliation?.variances??{}).some(v=>Number.isSafeInteger(v)&&v!==0)).length};
 const orders=await p.dated('customerStoreOrders',i.from,i.to),captured=orders.filter(r=>r.data.payment?.provider==='razorpay'&&r.data.payment?.status==='captured'&&r.data.payment?.verifiedAt);
 const actualDirect=completed(sales).filter(s=>!['credit','cod'].includes(text(s.data.paymentMode).toLowerCase())).map(s=>directPaidParts(s.data));
 const methods=new Map<string,number>();let held=0;for(const o of actualDirect){if(o.issue){held++;continue;}for(const part of o.parts)methods.set(part.method,safeAdd(methods.get(part.method)??0,part.paise));}
 return view({directRecordedPartsPaise:Object.fromEntries(methods),heldDirectInvoices:held,recordedInvoicePaid:sumMoney(completed(sales).map(r=>r.data.paidAmount)),linkedReceiptRecords:receipts.length,receiptAmountRecorded:sumMoney(receipts.map(r=>r.data.amount)),paymentAudit:auditCounts,drawerReconciliation:drawerCounts,razorpayCapturedValue:sumMoney(captured.map(r=>r.data.total)),razorpayCapturedCount:captured.length,bankSettledPaise:null,courierRemittedPaise:null,basis:'invoice collections, receipts and verified gateway captures are distinct cohorts; do not add them or interpret as actual bank settlement'},['Bank statements, Razorpay payout and courier remittance feeds unavailable. Payment audit is recorded-data validation, not settlement verification.'],'provisional');
}
/** Typed reports, all outputs aggregations / positive field lists, never source docs. */
export async function buildBiView(p:ReadPort,i:BiInput,now=Date.now()):Promise<View>{
 switch(i.report){
  case 'sales':return salesView(await periodSales(p,i),i);
  case 'overview':{const raw=await periodSales(p,i),s=salesView(raw,i),a=await accounting(p,i,raw),e=await expenseReport(p,i);return view({sales:s.data,accounting:a.data,expenses:e.data},[...s.warnings,...a.warnings,...e.warnings],'provisional');}
  case 'accounting':return accounting(p,i,await periodSales(p,i));
  case 'inventory':return inventoryReport(p,i,now);
  case 'expenses':return expenseReport(p,i);
  case 'customer':return customer(p,i);
  case 'whatsapp':return whatsapp(p,i);
  case 'orders':return orders(p,i);
  case 'exhibition':return exhibition(p,i);
  case 'payments':return payments(p,i);
  case 'crm':case 'metaAttribution':return view(null,['Exact CRM call/cohort and Meta acquisition evidence require the separately bounded CRM reader.'],'unavailable');
 }
}
export const reportMetadata=metadata;
