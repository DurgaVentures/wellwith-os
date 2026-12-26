import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {thermalReceiptHtml,thermalReceiptImageLines} from '../src/modules/sales/thermalReceipt.mjs';
const fixture={title:'GST TAX INVOICE',invoiceNo:'EX-2026-27/000485',date:'2026-12-26',channel:'EXHIBITION',legalName:'DURGA VENTURES',address:'Shop No. 6, Kadri Market Complex, Mangaluru',gstin:'29FIXTURE1234Z1',phone:'9999999999',customerName:'Synthetic <Customer>',customerAddress:'A long address with a very long street name and fixture city',mobile:'9876543210',customerGstin:'29FIXTURE1234Z2',placeOfSupply:'Karnataka (29)',paymentMode:'UPI',footer:'Thank you for your business!',rows:[{index:1,name:'VeryLongUnbrokenProductNameThatMustWrapWithoutTruncation'+ ' Kannada ಕನ್ನಡ fixture',sku:'LONG-SKU',hsn:'21069099',qty:2,unit:'bottle',rate:118,gst:18,taxable:200,cgst:18,sgst:18,igst:0,gross:236},{index:2,name:'Second product',sku:'S2',hsn:'12345678',qty:1,unit:'piece',rate:105,gst:5,taxable:100,cgst:2.5,sgst:2.5,igst:0,gross:105}],taxableTotal:300,cgstTotal:20.5,sgstTotal:20.5,igstTotal:0,total:341,sameState:true};
const html=thermalReceiptHtml(fixture);
const plan=thermalReceiptImageLines(fixture,(text,size)=>Array.from(text).length*size/2);const all=plan.filter(x=>x.text!==undefined).map(x=>x.text).join('');for(const value of ['VeryLongUnbrokenProductNameThatMustWrapWithoutTruncation Kannada ಕನ್ನಡ fixture','Synthetic <Customer>','Rs. 341.00','Rs. 20.50','HSN: 21069099','DURGA VENTURES'])assert.ok(all.includes(value),value);
const datedFixture={...fixture,actualSaleDate:'2026-12-25'};
const correctedHtml=thermalReceiptHtml(datedFixture);
assert.ok(correctedHtml.includes('Invoice date: 2026-12-26')&&correctedHtml.includes('Actual sale date: 2026-12-25'));
const correctionLines=thermalReceiptImageLines(datedFixture,(text,size)=>Array.from(text).length*size/2).filter(x=>x.text!==undefined).map(x=>x.text).join('');
assert.ok(correctionLines.includes('Invoice date: 2026-12-26')&&correctionLines.includes('Actual sale date: 2026-12-25'));
assert.ok(html.includes('&lt;Customer&gt;'));assert.ok(!html.includes('<Customer>'));
const source=readFileSync(new URL('../src/modules/sales/SalesRegister.svelte',import.meta.url),'utf8');
for(const expected of ['id="bill-print"','id="bill-thermal"','id="bill-pdf"','id="bill-whatsapp-pdf"','const thermalData={title,invoiceNo:sale.invoiceNo','rows,taxableTotal,cgstTotal,sgstTotal,igstTotal,total,sameState','receipt.print()'])assert.ok(source.includes(expected),expected);
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [219,320,390,768,1280]){
  const page=await browser.newPage({viewport:{width,height:844}});
  await page.setContent(html);
  assert.ok(await page.getByRole('button',{name:'Print 58 mm'}).isVisible());
  for(const value of ['DURGA VENTURES','EX-2026-27/000485','21069099','Rs. 300.00','Rs. 20.50','Rs. 341.00','Synthetic <Customer>'])assert.ok(await page.getByText(value,{exact:false}).first().isVisible(),value);
  assert.equal(await page.locator('.item-name').first().textContent(),'1. '+fixture.rows[0].name);
  await page.emulateMedia({media:'print'});
  assert.ok(await page.getByRole('button',{name:'Print 58 mm'}).isHidden());
  const geometry=await page.locator('.receipt').evaluate(el=>({width:el.getBoundingClientRect().width,scroll:el.scrollWidth,client:el.clientWidth,overflow:document.documentElement.scrollWidth>innerWidth+1}));
  assert.ok(geometry.width<=48*96/25.4+1,JSON.stringify(geometry));
  assert.ok(geometry.scroll<=geometry.client+1&&!geometry.overflow,JSON.stringify(geometry));
  console.log(width+'px: 48mm printable content, long name retained, GST totals and legal metadata, no overflow, toolbar hidden');
  await page.close();
 }
 const imagePage=await browser.newPage({viewport:{width:390,height:844}});
 await imagePage.setContent(html);
 const helper=readFileSync(new URL('../src/modules/sales/thermalReceipt.mjs',import.meta.url),'utf8').replace(/export (?:async )?function /g,m=>m.replace('export ',''));
 await imagePage.addScriptTag({content:helper});
 const image=await imagePage.evaluate(async data=>{const blob=await createThermalReceiptPng(data,document);const bitmap=await createImageBitmap(blob);return {type:blob.type,size:blob.size,width:bitmap.width,height:bitmap.height};},fixture);
 assert.equal(image.type,'image/png');assert.equal(image.width,384);assert.ok(image.height>300&&image.height<=4096&&image.size>100);
 const oversize=await imagePage.evaluate(async data=>{try{await createThermalReceiptPng({...data,rows:Array(100).fill(data.rows[0])},document);return 'unexpected';}catch(e){return e.message;}},fixture);
 assert.match(oversize,/too long.*Print 58 mm/);
 console.log('384-dot PNG: real canvas encoding, Unicode wrapping plan, full invoice fields, oversize fails instead of truncating');
 await imagePage.close();
 const p=await browser.newPage({viewport:{width:219,height:844}});
 await p.setContent(thermalReceiptHtml({...fixture,sameState:false,placeOfSupply:'Other state (27)',rows:fixture.rows.map(r=>({...r,igst:r.cgst+r.sgst,cgst:0,sgst:0})),igstTotal:41,cgstTotal:0,sgstTotal:0}));
 assert.equal(await p.locator('.totals').getByText('IGST',{exact:true}).count(),1);
 assert.equal(await p.locator('.totals').getByText('Rs. 41.00',{exact:true}).count(),1);
 assert.equal(await p.locator('.totals').getByText('Rs. 341.00',{exact:true}).count(),1);
 assert.equal(await p.locator('.totals').getByText('CGST',{exact:true}).count(),0);
 console.log('Interstate: IGST and total unchanged');
}finally{await browser.close();}
