import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const helperCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/pos/closingPayments.ts',import.meta.url),'utf8'));
const {directPaidParts}=await import('data:text/javascript;base64,'+Buffer.from(helperCode).toString('base64'));
const duplicateCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/expenses/counterExpenseDuplicateVoid.ts',import.meta.url),'utf8').replace(/import.*closingPayments[.]js';/,''));
const source=readFileSync(new URL('../functions/src/reporting/operationalJournal.ts',import.meta.url),'utf8');
const projection=source.slice(source.indexOf('  export type AccountType')).replace(/^  export /gm,'  ');
const {buildOperationalEntries,buildPaymentAudit,counterExpenseDuplicateVoid}=await import('data:text/javascript;base64,'+Buffer.from(helperCode+'\n'+duplicateCode+'\n'+stripTypeScriptTypes(projection)+'\nexport {buildOperationalEntries,buildPaymentAudit}').toString('base64'));
const split={status:'completed',total:100,paidAmount:100,paymentMode:'Split',paymentStatus:'paid',paymentBreakdown:[{method:'Cash',amount:20},{method:'UPI',amount:50},{method:'Card',amount:30}]};
const data=sale=>({sales:[{id:'s',data:sale}],receipts:[],creditNotes:[],purchases:[],supplierPayments:[],debitNotes:[],expenses:[],movements:[],batches:[]});
test('valid paid split goes to cash, UPI and card once; never into bank transfer',()=>{
 const parts=directPaidParts(split);assert.deepEqual(parts.parts,[{method:'Cash',paise:2000},{method:'UPI',paise:5000},{method:'Card',paise:3000}]);
 const {entries,warnings}=buildOperationalEntries(data(split));assert.equal(warnings.length,0);assert.equal(entries.length,1);
 const lines=entries[0].lines;
 for(const [code,value] of [['1000',20],['1010',50],['1030',30],['1020',0]])assert.equal(lines.filter(l=>l.accountCode===code).reduce((n,l)=>n+l.debit,0),value);
 assert.equal(entries[0].debitTotal,100);assert.equal(entries[0].creditTotal,100);
 const {totals}=buildPaymentAudit(data(split));assert.deepEqual([totals.cash,totals.upi,totals.card,totals.transfer],[20,50,30,0]);
});
test('invalid split reports source-file error instead of allocating invented cash',()=>{
 const bad={...split,paymentBreakdown:[{method:'Cash',amount:20},{method:'Card',amount:79}]};
 assert.ok(directPaidParts(bad).issue);const r=buildOperationalEntries(data(bad));assert.equal(r.entries.length,1);assert.equal(r.warnings.length,1);assert.equal(r.entries[0].lines.find(l=>l.accountCode==='1040').debit,100);assert.equal(r.entries[0].creditTotal,100);
 const a=buildPaymentAudit(data(bad));assert.ok(a.issues.some(i=>i.id.startsWith('payment-split')));assert.equal(a.totals.cash+a.totals.upi+a.totals.card+a.totals.transfer,0);
});
test('credit/COD not counted from invoice and cancelled invoices contribute no receipt',()=>{
 assert.deepEqual(directPaidParts({...split,paymentMode:'COD'}).parts,[]);
 assert.deepEqual(directPaidParts({...split,status:'cancelled'}).parts,[]);
});

test('repeated tender rows consolidate into one payment account',()=>{
 const sale={...split,paymentBreakdown:[{method:'Cash',amount:10},{method:'Cash',amount:10},{method:'Card',amount:80}]};
 const parts=directPaidParts(sale);assert.deepEqual(parts.parts,[{method:'Cash',paise:2000},{method:'Card',paise:8000}]);
 const projected=buildOperationalEntries(data(sale)).entries[0];assert.equal(projected.lines.filter(l=>l.accountCode==='1000').length,1);assert.equal(projected.debitTotal,100);
});

test('owner-corrected reporting date preserves COGS attribution but original cash timestamps',()=>{
 const receivedAt={toDate:()=>new Date('2026-12-27T09:10:00+05:30')};
 const stockAt={toDate:()=>new Date('2026-12-27T09:11:00+05:30')};
 const sale={...split,invoiceNo:'DATE-CHECK',saleDate:'2026-12-26',saleDateCorrectionId:'synthetic-date-correction',createdAt:receivedAt};
 const movement={id:'out',data:{type:'sales_out',sourceType:'pos_sale',sourceId:'s',referenceNo:'DATE-CHECK',productId:'p',batchId:'b',quantity:2,unitCost:10,movementDate:'2026-12-27',createdAt:stockAt}};
 const result=buildOperationalEntries({...data(sale),movements:[movement],batches:[{id:'b',data:{productId:'p',unitCost:10}}]});
 const saleEntry=result.entries.find(e=>e.id==='sale-s');
 const stockEntry=result.entries.find(e=>e.id==='movement-out');
 assert.equal(saleEntry.date,'2026-12-26');
 assert.equal(stockEntry.date,'2026-12-26');
 assert.equal(saleEntry.createdAt,receivedAt);
 assert.equal(stockEntry.createdAt,stockAt);
 assert.equal(stockEntry.lines.find(l=>l.accountCode==='5000').debit,20);
 assert.equal(saleEntry.lines.find(l=>l.accountCode==='1000').debit,20);
});

test('only audited exact direct duplicate marker removes expense from Books journal without inventing receipt',()=>{
 const known={businessUnit:'store',exhibitionId:'',exhibitionName:'',allocationType:'direct',recordedFrom:'cashier_shift',paymentSource:'store_counter',cashierShiftId:'syn-shift',expenseNo:'PC-20261228-AAAAAA',paymentMode:'Cash',paymentStatus:'paid',status:'paid',totalAmount:100,amountEntered:100,taxableAmount:100,paidAmount:100,outstandingAmount:0,gstRate:0,gstAmount:0,itcAmount:0,itcEligible:false,expenseDate:'2026-12-28',category:'Fuel'};
 const marker={version:1,eventId:'a'.repeat(64),shiftId:known.cashierShiftId,expenseNo:known.expenseNo,retainedExpenseNo:'PC-20261228-BBBBBBCCCC',paidPaise:10000};
 const voided={...known,counterExpenseDuplicateVoid:marker};
 assert.deepEqual(counterExpenseDuplicateVoid(voided),marker);
 for(const wrong of [{...voided,paidAmount:99},{...voided,staffExpenseRequestId:'retained'},{...voided,businessUnit:'exhibition'},{...voided,counterExpenseDuplicateVoid:{...marker,paidPaise:9999}},{...voided,counterExpenseDuplicateVoid:{...marker,shiftId:'foreign'}},{...voided,counterExpenseDuplicateVoid:{...marker,extra:true}},{...known,reviewStatus:'rejected'}])assert.equal(counterExpenseDuplicateVoid(wrong),null);
 const dup2={...known,expenseNo:'PC-20261228-CCCCCC',counterExpenseDuplicateVoid:{...marker,expenseNo:'PC-20261228-CCCCCC'}};
 const retained={...known,expenseNo:marker.retainedExpenseNo,staffExpenseRequestId:'retained'};
 const r=buildOperationalEntries({...data(null),sales:[],expenses:[{id:'retained',data:retained},{id:'void',data:voided},{id:'void2',data:dup2}]});
 assert.equal(r.entries.length,1);assert.equal(r.entries[0].entryNo,retained.expenseNo);assert.equal(r.entries[0].lines.filter(l=>l.accountCode==='1000').reduce((sum,l)=>sum+l.credit,0),100);assert.equal(r.entries[0].lines.filter(l=>l.accountCode==='1000').reduce((sum,l)=>sum+l.debit,0),0);
 assert.equal(voided.totalAmount,100);assert.equal(dup2.paidAmount,100);
});


const autoCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/pos/automaticCounterClose.ts',import.meta.url),'utf8').replace(/import.*closingPayments[.]js';/,''));
const {automaticCounterReview,isAutomaticallyClosed,counterReviewStatusLabel}=await import('data:text/javascript;base64,'+Buffer.from(helperCode+'\n'+autoCode).toString('base64'));
const autoSummary={version:1,shiftId:'auto',date:'2026-12-28',shiftStartedAt:Date.parse('2026-12-28T03:00:00Z'),asOf:Date.parse('2026-12-28T04:00:00Z'),openingCashPaise:10000,expectedCashPaise:10500,pettyCashPaise:500,pettyCount:1,shift:{cash:1000,upi:2000,card:3000,bank:0},otherCashMovements:0,unresolvedPayments:0,businessDayChanged:false,reviewDigest:'a'.repeat(64),automaticCloseEvidence:{version:1,unclearSourceCount:0},expenseEvidence:{totalCount:1,totalPaidPaise:500,uncertainCount:0,bySource:{legacy_unknown:{count:0}}}};
const zero={cashPaise:0,upiPaise:0,cardPaise:0};
test('automatic outcome is narrow, independently checked, and not a bank or human review',()=>{
 const outcome=automaticCounterReview(autoSummary,zero,{});
 assert.equal(outcome.outcome,'balanced');assert.deepEqual(outcome.reasons,[]);assert.equal(outcome.bankSettlementVerified,false);
 for(const [summary,variances,record,reason] of [
  [autoSummary,{...zero,cashPaise:1,upiPaise:-1},{},'tender_difference'],
  [{...autoSummary,shift:{...autoSummary.shift,bank:1}},zero,{},'bank_or_cheque_unchecked'],
  [{...autoSummary,otherCashMovements:1},zero,{},'other_cash'],
  [{...autoSummary,unresolvedPayments:1},zero,{},'unresolved_payment'],
  [{...autoSummary,businessDayChanged:true},zero,{},'cross_day'],
  [{...autoSummary,automaticCloseEvidence:undefined},zero,{},'unclear_source_evidence'],
  [{...autoSummary,expenseEvidence:{...autoSummary.expenseEvidence,uncertainCount:1}},zero,{},'unclear_source_evidence'],
  [autoSummary,zero,{counterExpenseCorrectionVersion:'a'.repeat(64)},'counter_correction']
 ])assert.ok(automaticCounterReview(summary,variances,record).reasons.includes(reason));
 const record={status:'auto_closed',openingCash:100,closingCash:105,cashierUid:'actor',closedBy:'actor',closedAt:new Date(),automaticCounterReview:outcome,closingReconciliation:{...autoSummary,observedCashPaise:10500,observedUpiPaise:2000,observedCardPaise:3000,variances:zero}};
 assert.equal(isAutomaticallyClosed('auto',record),true);assert.equal(counterReviewStatusLabel('auto',record),'Automatically balanced');
 for(const invalid of [{...record,closedBy:'other'},{...record,reviewedBy:'human'},{...record,closingCash:106},{...record,closingReconciliation:{...record.closingReconciliation,shiftStartedAt:Date.parse('2026-12-27T03:00:00Z')}},{...record,automaticCounterReview:undefined}]){
  assert.equal(isAutomaticallyClosed('auto',invalid),false);assert.equal(counterReviewStatusLabel('auto',invalid),'Auto-close evidence unavailable');
 }
});
