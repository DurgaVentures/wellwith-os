import {test} from 'node:test';import assert from 'node:assert/strict';import {writeFileSync,mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import {execFileSync} from 'node:child_process';import {invoicePrintModel} from '../lib/whatsapp/invoicePrintModel.js';import {renderInvoicePdf} from '../lib/whatsapp/invoicePdfRenderer.js';import {fixture,company} from './whatsappInvoicePrint.fixture.mjs';
test('Node PDF renders exact saved invoice model for all four channels, no internal notes, Kannada text, repeatable pages',async()=>{
 const tmp=mkdtempSync(join(tmpdir(),'wa-pdf-'));
 try {
  for(const channel of ['store','exhibition','online','b2b']){
   const model=invoicePrintModel(fixture(channel),company),pdf=await renderInvoicePdf(model);
   assert.equal(pdf.subarray(0,5).toString(),'%PDF-');assert.deepEqual(pdf,await renderInvoicePdf(model));
   const p=join(tmp,channel+'.pdf');writeFileSync(p,pdf);
   const text=execFileSync('pdftotext',[p,'-'],{encoding:'utf8'});
   assert.ok(text.includes(model.invoiceNo)&&text.includes('Demo Foods')&&text.includes('105.21')&&text.includes('Test food')&&text.includes('Grand total'),text);
   assert.ok(!text.includes('PRIVATE')&&!text.includes('unitCost'));
  }
  const f=fixture('store');f.customerName='ಕನ್ನಡ ಗ್ರಾಹಕ / Sample customer';f.customerAddress='ಮಂಗಳೂರು, ಕರ್ನಾಟಕ';
  f.items=Array.from({length:44},(_,i)=>f.items.map(x=>({...x,productName:i===0?'ಕನ್ನಡ ಉತ್ಪನ್ನ '+x.productName:x.productName}))).flat();
  for(const k of ['taxableValue','cgst','sgst','igst','totalTax','grossValue'])f.gstSnapshot[k]=Math.round(f.gstSnapshot[k]*44*100)/100;
  f.total=f.gstSnapshot.grossValue;
  const model=invoicePrintModel(f,company),pdf=await renderInvoicePdf(model);const p=join(tmp,'kannada.pdf');writeFileSync(p,pdf);
  const text=execFileSync('pdftotext',[p,'-'],{encoding:'utf8'});const info=execFileSync('pdfinfo',[p],{encoding:'utf8'});
  const pages=Number(/Pages:\s+(\d+)/.exec(info)?.[1]);assert.ok(pages>=3&&pages<=15,info);
  assert.ok(text.includes('ಕನ್ನಡ')&&text.includes('Sample customer')&&text.includes('Grand total')&&text.includes('4,629.24'),text.slice(0,1000));
  assert.equal((text.match(/Grand total/g)||[]).length,1);
  assert.deepEqual(pdf,await renderInvoicePdf(model));writeFileSync('/tmp/wellwith-invoice-cloud-synthetic.pdf',pdf);
  console.log('PASS all channels, Kannada 88 rows, '+pages+' A4 pages, exact deterministic PDF bytes, no internal notes');
 }finally{rmSync(tmp,{recursive:true,force:true});}
});
