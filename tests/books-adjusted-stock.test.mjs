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
test('COGS includes releases, additional issues and saleable partial returns exactly once',()=>{
 const row=(type,quantity,stockDirection)=>({id:type+stockDirection,data:{type,quantity,stockDirection,sourceType:'pos_invoice_edit',sourceId:'s',referenceNo:'I1',productId:'p',batchId:'b',editHistoryId:'h'}});
 const movements=[row('sales_out',2),row('physical_count_adjustment',1,'in'),row('physical_count_adjustment',2,'out'),row('customer_return_in',1),row('customer_return_quarantine',1),row('physical_count_adjustment',2,'bad')];
 const {net,warnings}=ledger({adjustedStock:true},[],0,{movements,batches:[{id:'b',data:{productId:'p',unitCost:10}}]});
 assert.equal(net('5000'),20);assert.equal(net('1200'),-20);
 assert.ok(warnings.some(w=>w.includes('unmatched invoice stock')));
});

test('void invoice keeps original movement and matched reversal balances the inventory cost',()=>{
 const sale={status:'cancelled',cancellationId:'s'};
 const out={id:'out',data:{type:'sales_out',sourceType:'pos_sale',sourceId:'s',referenceNo:'I1',productId:'p',batchId:'b',quantity:2,unitCost:10}};
 const reversal={id:'void',data:{type:'invoice_cancel_reversal',sourceType:'invoice_cancel',sourceId:'s',referenceNo:'I1',productId:'p',batchId:'b',quantity:2,unitCost:10,reversalOfMovementId:'out',cancellationId:'s'}};
 let result=ledger(sale,[],0,{movements:[out,reversal],batches:[{id:'b',data:{productId:'p',unitCost:10}}]});
 assert.equal(result.net('5000'),0);assert.equal(result.net('1200'),0);assert.equal(result.net('4000'),0);
 result=ledger(sale,[],0,{movements:[out,{...reversal,data:{...reversal.data,quantity:3}}],batches:[{id:'b',data:{productId:'p',unitCost:10}}]});
 assert.equal(result.net('5000'),20);assert.ok(result.warnings.some(w=>w.includes('unmatched invoice cancellation')));
});
