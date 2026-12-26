import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const helperCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/pos/closingPayments.ts',import.meta.url),'utf8'));
const {directPaidParts}=await import('data:text/javascript;base64,'+Buffer.from(helperCode).toString('base64'));
const source=readFileSync(new URL('../src/modules/books/Books.svelte',import.meta.url),'utf8');
const projection=source.slice(source.indexOf('  type AccountType'),source.indexOf('  let loading='));
const {buildOperationalEntries,buildPaymentAudit}=await import('data:text/javascript;base64,'+Buffer.from(helperCode+'\n'+stripTypeScriptTypes(projection)+'\nexport {buildOperationalEntries,buildPaymentAudit}').toString('base64'));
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
