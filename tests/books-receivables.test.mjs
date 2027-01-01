import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';

// Exercise the actual pure projection functions in Books, without Firebase or a DOM.
const helperCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/pos/closingPayments.ts',import.meta.url),'utf8'));
const duplicateCode=stripTypeScriptTypes(readFileSync(new URL('../functions/src/expenses/counterExpenseDuplicateVoid.ts',import.meta.url),'utf8').replace(/import.*closingPayments[.]js';/,''));
const source=readFileSync(new URL('../functions/src/reporting/operationalJournal.ts',import.meta.url),'utf8');
const projection=source.slice(source.indexOf('  export type AccountType')).replace(/^  export /gm,'  ');
const {buildOperationalEntries,buildPaymentAudit}=await import('data:text/javascript;base64,'+
  Buffer.from(helperCode+'\n'+duplicateCode+'\n'+stripTypeScriptTypes(projection)+'\nexport {buildOperationalEntries,buildPaymentAudit}').toString('base64'));
const invoice={status:'completed',customerId:'a',invoiceNo:'I1',total:100,paidAmount:0,balanceDue:100,paymentMode:'COD',paymentStatus:'unpaid'};
const receipt=(amount,paymentMode='UPI')=>({id:paymentMode,data:{invoiceNo:'I1',saleId:'s',customerId:'a',amount,paymentMode}});
function ledger(fields={},receipts=[],credit=0,other={}){
  const sale={...invoice,...fields};
  const data={sales:[{id:'s',data:sale}],receipts,creditNotes:credit?[{id:'n',data:{totalAmount:credit,saleId:'s'}}]:[],purchases:[],supplierPayments:[],debitNotes:[],expenses:[],movements:[],batches:[],...other};
  const {entries,warnings}=buildOperationalEntries(data);
  const lines=entries.flatMap(e=>e.lines);
  for(const e of entries)assert.equal(e.debitTotal,e.creditTotal);
  return {net:code=>lines.filter(l=>l.accountCode===code).reduce((v,l)=>v+l.debit-l.credit,0),warnings,audit:buildPaymentAudit(data)};
}
test('unpaid COD has no cash or bank debit',()=>{
  const {net,audit}=ledger();assert.equal(net('1100'),100);assert.equal(audit.totals.cod,100);
  for(const code of ['1000','1010','1020','1030'])assert.equal(net(code),0);
});
test('partial COD and two-tender receipts post only once',()=>{
  const partial=ledger({paymentStatus:'partial',paidAmount:40,balanceDue:60},[receipt(40)]);
  assert.equal(partial.net('1100'),60);assert.equal(partial.net('1010'),40);
  const {net,audit}=ledger({paymentStatus:'paid',paidAmount:100,balanceDue:0},[receipt(40),receipt(60,'Cash')]);
  assert.equal(net('1100'),0);assert.equal(net('1000'),60);assert.equal(net('1010'),40);assert.equal(net('1020'),0);assert.deepEqual(audit.issues,[]);
});
test('COD credit reduces only outstanding AR and excess is customer credit',()=>{
  const {net}=ledger({paidAmount:70,balanceDue:0,creditNoteAmount:50},[receipt(70)],50);
  assert.equal(net('1100'),0);assert.equal(net('2200'),-20);assert.equal(net('1010'),70);
});
test('unproven or mismatched settlement never manufactures a collection',()=>{
  const missing=ledger({paidAmount:100,balanceDue:0,paymentStatus:'paid'});
  assert.equal(missing.net('1100'),100);assert.ok(missing.audit.issues.some(i=>i.id.startsWith('payment-receipt-total')));
  const bad=receipt(100);bad.data.customerId='other';
  const rejected=ledger({},[bad]);assert.equal(rejected.net('1010'),0);assert.equal(rejected.warnings.length,1);
});
test('Credit and direct Cash are unchanged',()=>{
  assert.equal(ledger({paymentMode:'Credit'},[receipt(40)]).net('1100'),60);
  const {net}=ledger({paymentMode:'Cash',paidAmount:100},[receipt(100)]);
  assert.equal(net('1000'),100);assert.equal(net('1010'),0);
});
