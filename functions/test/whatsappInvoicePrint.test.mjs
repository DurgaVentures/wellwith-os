import assert from 'node:assert/strict';
import {test} from 'node:test';
import {invoicePrintModel} from '../lib/whatsapp/invoicePrintModel.js';
import {company,fixture} from './whatsappInvoicePrint.fixture.mjs';

for(const channel of ['store','exhibition','b2b','online']){
 test(channel+' retains the recorded A4 fields, odd-paise tax split and free row',()=>{
  const sale=fixture(channel);
  const before=structuredClone(sale);
  const model=invoicePrintModel(sale,company);
  assert.deepEqual(model,invoicePrintModel(structuredClone(sale),structuredClone(company)));
  assert.deepEqual(sale,before);
  assert.equal(model.invoiceNo,sale.invoiceNo);
  assert.equal(model.channel,channel.toUpperCase());
  assert.equal(model.invoiceDate,'2026-04-02');
  assert.equal(model.actualSaleDate,channel==='exhibition'?'2026-04-01':'');
  assert.equal(model.rows.length,2);
  assert.equal(model.rows[1].hsn,'—');
  assert.equal(model.rows[1].gross,0);
  assert.equal(model.taxableTotal,100.2);
  assert.equal(model.grandTotal,105.21);
  assert.deepEqual(model.taxes,['store','exhibition'].includes(channel)
    ? [{label:'CGST',amount:2.51},{label:'SGST',amount:2.50}] : [{label:'IGST',amount:5.01}]);
  assert.doesNotMatch(JSON.stringify(model),/PRIVATE|costSnapshot|unitCost/);
 });
}
test('hold legacy, mismatched, cancelled and incomplete invoices instead of repricing',()=>{
 for(const change of [s=>delete s.items[0].gstSnapshot,s=>s.items[0].gstSnapshot.cgst=2.5,
    s=>s.total=1,s=>s.items[0].lineTotal=100,s=>s.status='cancelled',s=>s.invoiceNo='',
    s=>s.invoiceIssueDate='2026-02-30',s=>s.gstSnapshot.sellerStateCode='01',s=>s.customerStateCode='01',
    s=>s.gstSnapshot.grossValue=105.215,s=>s.items[0].gstRate=NaN]){
  const sale=fixture('store');
  change(sale);
  assert.throws(()=>invoicePrintModel(sale,company),/Hold for review/);
 }
 assert.throws(()=>invoicePrintModel(fixture('store'),{}),/Hold for review/);
});
