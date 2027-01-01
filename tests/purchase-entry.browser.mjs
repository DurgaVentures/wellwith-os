import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5181,strictPort:true},plugins:[{name:'purchase-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Purchases from './modules/purchases/Purchases.svelte';import './styles/global.css';mount(Purchases,{target:document.getElementById('app')});`;
 if(id.endsWith('/Purchases.svelte'))return source
 .replace("import { observeComponentAuth } from '../../services/firebase/componentAuth';",`const observeComponentAuth=(a:any,cb:()=>void)=>{(window as any).__purchaseAuth=(uid:string|null)=>{a.currentUser=uid?{uid}:null;cb();};cb();};`)
 .replace("import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';",`
 const collection=(_db:any,name:string)=>name,doc=(_db:any,name:string,id:string)=>({name,id});
 const query=(name:string,...filters:any[])=>({name,filters}),where=(field:string,op:string,value:string)=>({field,op,value});
 const getDoc=async()=>({exists:()=>true,data:()=>({role:'owner',status:'active'})});
 const product={id:'p',name:'Synthetic bottle',sku:'FIX',purchaseCost:100,expiryTracking:true,status:'active'};
 const supplier={id:'s',name:'Synthetic supplier',status:'active'};
 const legacy={id:'old',purchaseNo:'LEGACY-PO',supplierInvoiceNo:'LEGACY',supplierId:'s',supplierName:'Synthetic supplier',status:'active',purchaseOrderId:'old-po',items:[{productId:'p',productName:'Synthetic bottle',quantity:3,unitCost:100,purchaseOrderLineIndex:0}]};
 const getDocs=async(request:any)=>{const name=typeof request==='string'?request:request.name;const filters=typeof request==='string'?[]:request.filters;((window as any).__purchaseReads??=[]).push({name,filters});const done=JSON.parse(sessionStorage.getItem('fixture-posted')||'null');const rows:Record<string,any[]>={exhibitionEvents:[{id:'a',eventName:'Synthetic Expo',venue:'Hall A',city:'City A',status:'active',stockScopeVersion:1},{id:'b',eventName:'Synthetic Expo',venue:'Hall B',city:'City B',status:'active',stockScopeVersion:1},{id:'closed',eventName:'Closed',status:'closed',stockScopeVersion:1}],products:[product],suppliers:[supplier],purchaseInvoices:[legacy,...(done?[{...legacy,id:'new',purchaseOrderId:'',purchaseNo:'FIX-1',supplierInvoiceNo:'SYN-1',items:done.invoice.items.map((x:any)=>({...x,productName:'Synthetic bottle'})),totalAmount:1100,balanceDue:1100}]:[])],purchaseOrderLineProgress:[{id:'old-po_0',purchaseOrderId:'old-po',lineIndex:0,receivedQty:3}],purchaseReceiptProgress:done?[{id:'progress',purchaseInvoiceId:'new',lineIndex:0,receivedQty:done.receipt.lines[0].quantity}]:[],purchaseInvoiceAudit:[{id:'a1',purchaseInvoiceId:'old',reason:'Old invoice exact correction',changedAt:'2027-01-01'},{id:'a2',purchaseInvoiceId:'new',reason:'New invoice exact correction',changedAt:'2027-01-02'},{id:'missing',reason:'Unlinked legacy audit'}],purchaseGoodsReceipts:Array.from({length:105},(_,i)=>({id:'receipt-'+i,receiptNo:'FIX-R-'+i,receivedDate:i>=103?'':'2027-01-'+String(1+i%28).padStart(2,'0')}))};if(name==='purchaseInvoiceAudit'&&(window as any).__holdPurchaseAudit){(window as any).__holdPurchaseAudit=false;await new Promise<void>(resolve=>(window as any).__releasePurchaseAudit=resolve);}const matching=(rows[name]||[]).filter(x=>filters.every((f:any)=>f.op==='=='&&x[f.field]===f.value));return {docs:matching.map(x=>({id:x.id,data:()=>x})),metadata:{fromCache:false,hasPendingWrites:false}};};
 `)
 .replace("import { auth, db, functions } from '../../services/firebase/client';",`const auth={currentUser:{uid:'fixture'}},db={},functions={};`)
 .replace("import { httpsCallable } from 'firebase/functions';",`
 const httpsCallable=(_f:any,name:string)=>async(payload:any)=>{const calls=JSON.parse(sessionStorage.getItem('fixture-calls')||'[]');calls.push({name,payload});sessionStorage.setItem('fixture-calls',JSON.stringify(calls));if(name==='recordPurchaseInvoiceWithStock'){await new Promise(r=>setTimeout(r,250));if(!sessionStorage.getItem('fixture-lost')){sessionStorage.setItem('fixture-lost','yes');sessionStorage.setItem('fixture-posted',JSON.stringify(payload));throw Error('synthetic response lost');}const replay=JSON.parse(sessionStorage.getItem('fixture-posted')!);if(JSON.stringify(replay)!==JSON.stringify(payload))throw Error('changed retry');return {data:{saved:true,id:'new',purchaseNo:'FIX-1',receiptNo:'R-1',replayed:true,...(payload.receipt.exhibitionId?{exhibitionId:payload.receipt.exhibitionId}:{}),lines:payload.receipt.lines.map((l:any)=>({qty:l.quantity,damagedQty:l.damagedQty,saleableQty:l.quantity-l.damagedQty}))}};}throw Error('unexpected synthetic call');};
 `);
}},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 const p=await browser.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(20000);
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5181/');
 await p.getByRole('button',{name:/New purchase/}).click();
 const form=p.locator('.manual-invoice-form');
 await form.locator('.manual-invoice-grid select').nth(0).selectOption('s');
 await form.getByLabel('Supplier invoice number *').fill('SYN-1');
 await form.getByLabel('Warehouse',{exact:true}).selectOption('exhibition');await form.getByLabel('Exhibition location').locator('option[value=a]').waitFor({state:'attached'});assert.deepEqual(await form.getByLabel('Exhibition location').locator('option').evaluateAll(es=>es.map(e=>e.value)),['','a','b']);await form.getByLabel('Exhibition location').selectOption('a');
 await form.locator('.manual-line select').first().selectOption('p');
 await form.getByLabel('Billed qty',{exact:true}).fill('10');
 assert.equal(await form.getByLabel('Received qty').inputValue(),'10');await form.getByLabel('Received qty').fill('8');
 await form.getByLabel('Rate (₹)').fill('100');
 await form.getByLabel('GST %').fill('10');
 await form.getByLabel('Batch number *').fill('SYN-B');
 await form.getByLabel('Manufactured · month/year').fill('2025-01');
 await form.getByLabel('Expiry · month/year').fill('2099-12');
 await form.getByLabel('Damaged').fill('1');
 assert.equal(await form.locator('.line-total').filter({hasText:'Saleable'}).locator('b').innerText(),'7');
 assert.match(await form.locator('.manual-total').innerText(),/1,100/);
 await form.getByRole('button',{name:'Save & add next'}).click();assert.equal(await form.locator('.manual-line').count(),1);assert.equal(await form.locator('.purchase-item').count(),1);
 await p.reload();await p.getByRole('button',{name:/New purchase/}).click();assert.equal(await form.locator('.purchase-item').count(),1);
 await form.getByRole('button',{name:'Save purchase & stock'}).click();
 await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length===1);
 await p.getByText('Purchase outcome not confirmed.',{exact:false}).waitFor();
 const calls=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));
 assert.equal(calls.length,1);assert.equal(calls[0].name,'recordPurchaseInvoiceWithStock');assert.equal(calls[0].payload.receipt.exhibitionId,'a');
 assert.deepEqual(calls[0].payload.invoice.items,[{productId:'p',quantity:10,unitCost:100,gstRate:10}]);
 assert.equal(calls[0].payload.receipt.warehouseId,'exhibition');
 assert.equal(calls[0].payload.receipt.lines[0].quantity,8);
 assert.equal(calls[0].payload.receipt.lines[0].damagedQty,1);assert.equal(calls[0].payload.receipt.lines[0].mfgDate,'2025-01-01');assert.equal(calls[0].payload.receipt.lines[0].expiryDate,'2099-12-31');
 assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith-purchases-v1:fixture')).kind),'combined');
 await p.reload();
 await p.getByRole('button',{name:'Retry same supplier invoice'}).click();
 await p.getByText('Supplier invoice FIX-1 and stock recorded together.',{exact:false}).waitFor();
 const retry=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')));
 assert.equal(retry.length,2);assert.deepEqual(retry[1],retry[0]);
 assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith-purchases-v1:fixture')),null);
 assert.equal(await p.locator('.manual-invoice-form').count(),0);
 // Open register: omitted purely presentational collections. Exact audit query,
 // missing-key legacy excluded identically to prior selectedInvoiceId filter.
 assert.equal(await p.evaluate(()=>window.__purchaseReads.filter(x=>['purchaseInvoiceAudit','purchaseGoodsReceipts'].includes(x.name)).length),0);
 const oldDetails=p.locator('tr').filter({hasText:'LEGACY-PO'}).getByRole('button',{name:'Details',exact:true});
 const newDetails=p.locator('tr').filter({hasText:'FIX-1'}).getByRole('button',{name:'Details',exact:true});
 await oldDetails.click();await p.getByText(/Old invoice exact correction/).waitFor();assert.equal(await p.getByText(/Unlinked legacy audit/).count(),0);assert.equal(await p.getByText(/New invoice exact correction/).count(),0);
 assert.deepEqual(await p.evaluate(()=>window.__purchaseReads.find(x=>x.name==='purchaseInvoiceAudit').filters),[{field:'purchaseInvoiceId',op:'==',value:'old'}]);
 await p.getByRole('button',{name:'Close details',exact:true}).click();
 await p.evaluate(()=>window.__holdPurchaseAudit=true);await oldDetails.click();await p.getByText('Loading invoice change history…',{exact:true}).waitFor();await p.waitForFunction(()=>typeof window.__releasePurchaseAudit==='function');
 await p.getByRole('button',{name:'Close details',exact:true}).click();await newDetails.click();await p.getByText(/New invoice exact correction/).waitFor();await p.evaluate(()=>window.__releasePurchaseAudit());assert.equal(await p.getByText(/Old invoice exact correction/).count(),0);
 await p.getByRole('button',{name:'Close details',exact:true}).click();await p.getByRole('button',{name:'Receipts',exact:true}).click();
 const receiptRows=p.locator('.receipts-table tbody tr');await receiptRows.first().waitFor();await p.waitForFunction(()=>document.querySelectorAll('.receipts-table tbody tr').length===100);
 const expected=Array.from({length:105},(_,i)=>({label:'FIX-R-'+i,date:i>=103?'':'2027-01-'+String(1+i%28).padStart(2,'0')})).sort((a,b)=>b.date.localeCompare(a.date)).slice(0,100).map(x=>x.label);
 assert.deepEqual(await receiptRows.locator('td:first-child b').allTextContents(),expected);
 const count=await p.evaluate(()=>window.__purchaseReads.filter(x=>x.name==='purchaseGoodsReceipts').length);assert.equal(count,1);
 await p.getByRole('button',{name:/Bills/}).click();await p.getByRole('button',{name:'Receipts',exact:true}).click();assert.equal(await p.evaluate(()=>window.__purchaseReads.filter(x=>x.name==='purchaseGoodsReceipts').length),count);

 await p.getByRole('button',{name:/Pending stock/}).click();assert.equal(await p.getByRole('button',{name:'Receive remaining',exact:true}).count(),2);
 await p.getByRole('button',{name:'Receive remaining',exact:true}).first().click();
 await p.getByRole('button',{name:'Confirm remaining stock · 1 lines'}).waitFor();
 assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')).length),2);
 console.log('Single manual bill, full payable/7 saleable/1 damaged/2 missing, exact retry after reload, legacy PO remaining-stock path retained; no external network.');
 const revoked=await browser.newPage({viewport:{width:390,height:844}});revoked.setDefaultTimeout(20000);await revoked.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await revoked.goto('http://127.0.0.1:5181/');
 await revoked.evaluate(()=>window.__holdPurchaseAudit=true);await revoked.locator('tr').filter({hasText:'LEGACY-PO'}).getByRole('button',{name:'Details',exact:true}).click();await revoked.waitForFunction(()=>typeof window.__releasePurchaseAudit==='function');await revoked.evaluate(()=>window.__purchaseAuth(null));await revoked.evaluate(()=>window.__releasePurchaseAudit());await revoked.getByText(/Purchases access unavailable/).waitFor();assert.equal(await revoked.getByText(/Old invoice exact correction/).count(),0);await revoked.close();
 console.log('Purchase display fixture: no startup receipt/audit queries, exact invoice filter, missing-key legacy excluded as before, old response discarded, exact top100 sort and same-scope reuse, late auth revocation blocked.');

 for(const width of [320,390,768,1280]){
  const page=await browser.newPage({viewport:{width,height:844}});page.setDefaultTimeout(20000);
  await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await page.goto('http://127.0.0.1:5181/');await page.getByRole('button',{name:/New purchase/}).click();
  const f=page.locator('.new-purchase');await f.getByLabel('Supplier *').selectOption('s');await f.getByLabel('Supplier invoice number *').fill('LAYOUT');
  await f.getByLabel('Product *').selectOption('p');await f.getByLabel('Billed qty').fill('5');await f.getByLabel('Received qty').fill('0');
  assert.equal(await f.getByLabel('Batch number *').count(),0);await f.getByRole('button',{name:'Save & add next'}).click();
  assert.equal(await f.locator('.manual-line').count(),1);assert.equal(await f.locator('.purchase-item').count(),1);
  await f.getByLabel('Product *').selectOption('p');await f.getByLabel('Billed qty').fill('112');await f.getByLabel('Rate type').selectOption('inclusive');await f.getByLabel('Rate (₹)').fill('400');await f.getByLabel('GST %').fill('5');assert.match(await f.locator('.entry-metrics').innerText(),/44,800\.00/);assert.match(await f.locator('.manual-total').innerText(),/45,300\.00/);await f.getByLabel('Batch number *').fill('B-2');
  await f.getByLabel('Manufactured · month/year').fill('2025-01');await f.getByLabel('Expiry · month/year').fill('2099-12');
  assert.ok(await f.getByRole('button',{name:'Save item'}).isEnabled());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'purchase overflow '+width);
  await f.getByRole('button',{name:'Save item'}).click();assert.equal(await f.locator('.purchase-item').count(),2);
  await page.reload();await page.getByRole('button',{name:/New purchase/}).click();assert.equal(await f.locator('.purchase-item').count(),2);await f.getByRole('button',{name:'Edit',exact:true}).nth(1).click();assert.equal(await f.getByLabel('Rate type').inputValue(),'inclusive');assert.equal(await f.getByLabel('Rate (₹)').inputValue(),'400');await f.getByRole('button',{name:'Save item'}).click();
  await f.getByRole('button',{name:'Edit',exact:true}).first().click();assert.equal(await f.getByLabel('Received qty').inputValue(),'0');
  await f.getByRole('button',{name:'← Bills'}).click();await page.getByRole('button',{name:/Pending stock/}).click();
  await page.getByRole('button',{name:'Receive remaining',exact:true}).first().click();assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'remaining receipt overflow '+width);
  assert.equal(await page.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);await page.close();console.log(width+'px: one editor, zero receipt, saved cards, draft restore, pending receiving, no overflow or posting');
 }
 const inc=await browser.newPage({viewport:{width:390,height:844}});inc.setDefaultTimeout(20000);
 await inc.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await inc.goto('http://127.0.0.1:5181/');await inc.getByRole('button',{name:/New purchase/}).click();
 const fi=inc.locator('.new-purchase');await fi.getByLabel('Supplier *').selectOption('s');await fi.getByLabel('Supplier invoice number *').fill('GST-INCLUSIVE');await fi.getByLabel('Product *').selectOption('p');await fi.getByLabel('Billed qty').fill('112');await fi.getByLabel('Rate type').selectOption('inclusive');await fi.getByLabel('Rate (₹)').fill('400');await fi.getByLabel('GST %').fill('5');await fi.getByLabel('Damaged').fill('1');await fi.getByLabel('Batch number *').fill('INC');await fi.getByLabel('Manufactured · month/year').fill('2025-01');await fi.getByLabel('Expiry · month/year').fill('2099-12');assert.match(await fi.locator('.manual-total').innerText(),/44,800\.00/);await fi.getByRole('button',{name:'Save purchase & stock'}).click();await inc.getByText('Purchase outcome not confirmed.',{exact:false}).waitFor();const call=await inc.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls'))[0]);assert.deepEqual(call.payload.invoice.items,[{productId:'p',quantity:112,unitCost:400,gstRate:5,rateIncludesGst:true}]);await inc.close();console.log('Inclusive GST browser: Rs44800 exact, original selected rate preserved in secure payload.');

 const large=await browser.newPage({viewport:{width:390,height:844}});large.setDefaultTimeout(20000);
 await large.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await large.goto('http://127.0.0.1:5181/');
 const entry=i=>({productId:'p',productName:'Synthetic bottle',sku:'FIX',hsn:'',unit:'pcs',quantity:2,receivedQty:2,unitCost:400,gstRate:5,batchNo:'DRAFT-'+i,mfgDate:'2025-01',expiryDate:'2099-12',damagedQty:i===0?1:0,rateIncludesGst:true});
 const draft={uid:'fixture',supplierId:'s',invoiceNo:'DRAFT-20',invoiceDate:'2026-12-24',dueDate:'2027-01-24',taxType:'same',notes:'Saved before upgrade',warehouseId:'store',receivedDate:'2026-12-26',lines:Array.from({length:20},(_,i)=>entry(i))};
 await large.evaluate(d=>sessionStorage.setItem('wellwith-purchases-draft-v2:fixture',JSON.stringify(d)),draft);
 await large.reload();await large.getByRole('button',{name:/New purchase/}).click();const l=large.locator('.new-purchase');assert.equal(await l.locator('.purchase-item').count(),20);
 await l.getByRole('button',{name:'＋ Add product'}).click();await l.getByLabel('Product *').selectOption('p');await l.getByLabel('Batch number *').fill('DRAFT-20');await l.getByLabel('Manufactured · month/year').fill('2025-01');await l.getByLabel('Expiry · month/year').fill('2099-12');await l.getByRole('button',{name:'Save item'}).click();
 assert.equal(await l.locator('.purchase-item').count(),21);await large.waitForFunction(()=>JSON.parse(sessionStorage.getItem('wellwith-purchases-draft-v2:fixture')).lines.length===21);
 const saved=await large.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith-purchases-draft-v2:fixture')));assert.deepEqual(saved.lines.slice(0,20),draft.lines);
 await large.reload();await large.getByRole('button',{name:/New purchase/}).click();assert.equal(await l.locator('.purchase-item').count(),21);
 assert.ok(await l.getByRole('button',{name:'＋ Add product'}).isEnabled());assert.equal(await large.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-calls')||'[]').length),0);
 await large.close();console.log('20-item legacy draft retained exactly after refresh and 21st item added, no posting or data loss.');
}finally{await browser.close();await vite.close();}
