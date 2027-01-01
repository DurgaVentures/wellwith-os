// Synthetic only. Run via the dedicated GitHub PR check, never against production.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {indiaSaleWindow} from '../src/modules/sales/salesRegisterMetrics.mjs';
const requireFunctions=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp}=requireFunctions('firebase-admin/app');
const {getAuth}=requireFunctions('firebase-admin/auth');
const {getFirestore,Timestamp}=requireFunctions('firebase-admin/firestore');
assert.equal(process.env.GCLOUD_PROJECT,'demo-exhibition-replacement-ui');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId:'demo-exhibition-replacement-ui'}),db=getFirestore(app),auth=getAuth(app);
for(const role of ['super_admin','cashier','owner']){
  await auth.createUser({uid:role,email:role+'@example.test',password:'synthetic-password'});
  await db.doc('users/'+role).set({role,status:'active',name:'Synthetic '+role});
}
await db.doc('businessSettings/invoice').set({legalName:'Synthetic business'});
const w=indiaSaleWindow();
const base={channel:'store',status:'completed',paymentMode:'Cash',paymentStatus:'paid',paidAmount:1,balanceDue:0,customerId:'fixture',customerName:'Synthetic customer',customerMobile:'9876543210',createdBy:'cashier',items:[{productId:'fixture',productName:'Fixture product',sku:'FIXTURE',quantity:1,unit:'pcs',unitPrice:1,lineTotal:1}],subtotal:1,total:1,currency:'INR'};
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5175,strictPort:true},plugins:[{name:'sales-metrics-emulator',enforce:'pre',transform(source,id){if(id.endsWith('/AppShell.svelte'))return source.replace("$state('dashboard')","$state('sales')");if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});`;if(id.endsWith('/services/firebase/client.ts'))return `import {initializeApp} from 'firebase/app';import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';import {getFunctions,connectFunctionsEmulator} from 'firebase/functions';export const app=initializeApp({projectId:'demo-exhibition-replacement-ui',apiKey:'demo-key'}),db=getFirestore(app),auth=getAuth(app),functions=getFunctions(app,'asia-south1'),hasConfig=true;connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});connectFirestoreEmulator(db,'127.0.0.1',8080);connectFunctionsEmulator(functions,'127.0.0.1',5001);await signInWithEmailAndPassword(auth,(location.search.includes('cashier')?'cashier':location.search.includes('owner')?'owner':'super_admin')+'@example.test','synthetic-password');`; }},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 // The old transfer changed issued numbers directly. Exercise the replacement
 // review through the actual authenticated, registered read-only callable only.
 const fyStart=Number(w.today.slice(0,4))-(Number(w.today.slice(5,7))<4?1:0),fy=fyStart+'-'+String(fyStart+1).slice(-2),seqId='exhibition_'+fy.replace('-','_'),reviewInvoice='INV-'+fy+'/000526',secondNo='INV-'+fy+'/000527',thirdNo='INV-'+fy+'/000528';
 const period=w.today.slice(0,7),reviewAudit='2'.repeat(64),gate={period,status:'open',taxOpen:true,accountingOpen:true,auditId:reviewAudit,updatedBy:'owner'};
 const expiry=new Date(Date.parse(w.today)+30*86400000).toISOString().slice(0,10),earlier=Timestamp.fromMillis(Date.now()-2000),issued=Timestamp.fromMillis(Date.now()-1000);
 const sale={...base,invoiceNo:reviewInvoice,invoiceSequenceId:'store_'+fy.replace('-','_'),invoiceSequenceNumber:526,transactionChannel:'store',saleDate:w.today,invoiceIssueDate:w.today,createdAt:issued,invoiceIssuedAt:issued,total:900,subtotal:900,paidAmount:900,paymentMode:'UPI',customerStateCode:'29',items:[{productId:'review-caps',productName:'Synthetic replacement caps',quantity:1,stockQuantity:1,lineTotal:900}],gstSnapshot:{version:1,calculation:'inclusive',sellerStateCode:'29',placeOfSupplyStateCode:'29',grossValue:900,taxableValue:857.14,totalTax:42.86,cgst:21.43,sgst:21.43,igst:0}};
 const source={productId:'review-caps',productName:'Synthetic replacement caps',batchNo:'MFG1',mfgDate:w.today,expiryDate:expiry,receivedDate:w.today,quantityReceived:10,remainingQty:5,unitCost:722.86,status:'active',warehouseId:'store',warehouseType:'store',lastMovementId:'review-original',exhibitionId:''};
 const destination={...source,warehouseId:'exhibition',warehouseType:'exhibition',quantityReceived:2,remainingQty:2,sourceBatchId:'review-source',sourceTransferId:'review-transfer',lastMovementId:'review-in'};
 const {lastMovementId:unusedLast,...untouchedTarget}={...destination,initialMovementId:'review-in'};
 const movement={productId:source.productId,productName:source.productName,batchNo:source.batchNo,quantity:1,createdAt:issued,movementDate:w.today};
 const transferMovement={...movement,sourceType:'warehouse_transfer',sourceId:'review-transfer',quantity:2,createdAt:earlier};
 const fixture={
  'sales/review-replacement':sale,
  'sales/review-replacement-2':{...sale,invoiceNo:secondNo,invoiceSequenceNumber:527},
  'sales/review-replacement-3':{...sale,invoiceNo:thirdNo,invoiceSequenceNumber:528},
  'businessSettings/warehouseLocations':{channelIsolation:{version:1,status:'active'},locations:{store:{id:'store',type:'store',status:'active'},exhibition:{id:'exhibition',type:'exhibition',status:'active'}}},
  'exhibitionEvents/review-event':{eventName:'Synthetic Exhibition',startDate:w.today,endDate:w.today,status:'active',state:'Karnataka'},
  ['invoiceSequences/'+seqId]:{series:'exhibition',financialYear:fy,lastNumber:512},
  ['invoiceCorrectionPeriods/'+period]:gate,
  ['invoiceCorrectionPeriodHistory/'+reviewAudit]:{actor:'owner',after:gate},
  'inventoryBatches/review-source':source,'posStockBatches/review-source':source,
  'inventoryBatches/review-target':destination,'posStockBatches/review-target':destination,
  'inventoryBatches/untouched-target':untouchedTarget,'posStockBatches/untouched-target':destination,
  'inventoryBatches/independent-target':{...destination,sourceBatchId:'',sourceTransferId:'',quantityReceived:3,remainingQty:3,lastMovementId:'opening'},
  'posStockBatches/independent-target':{...destination,sourceBatchId:'',sourceTransferId:'',quantityReceived:3,remainingQty:3,lastMovementId:'opening'},
  'inventoryMovements/review-original':{...movement,type:'sales_out',sourceType:'pos_sale',sourceId:'review-replacement',channel:'store',referenceNo:reviewInvoice,batchId:'review-source'},
  'inventoryMovements/review-original-2':{...movement,type:'sales_out',sourceType:'pos_sale',sourceId:'review-replacement-2',channel:'store',referenceNo:secondNo,batchId:'review-source'},
  'inventoryMovements/review-original-3':{...movement,type:'sales_out',sourceType:'pos_sale',sourceId:'review-replacement-3',channel:'store',referenceNo:thirdNo,batchId:'review-source'},
  'warehouseTransfers/review-transfer':{status:'completed',sourceBatchId:'review-source',destinationBatchId:'review-target',productId:source.productId,batchNo:source.batchNo,quantity:2,fromWarehouse:'store',toWarehouse:'exhibition',movementDate:w.today,createdAt:earlier,sourceMovementId:'review-out',destinationMovementId:'review-in'},
  'inventoryMovements/review-out':{...transferMovement,type:'warehouse_transfer_out',batchId:'review-source',relatedBatchId:'review-target'},
  'inventoryMovements/review-in':{...transferMovement,type:'warehouse_transfer_in',batchId:'review-target',relatedBatchId:'review-source'}
 };
 for(const [path,data] of Object.entries(fixture))await db.doc(path).set(data);
 const snapshot=async()=>Promise.all(Object.keys(fixture).map(async path=>{const d=await db.doc(path).get();return [path,d.data(),d.updateTime.toMillis()];}));
 const before=await snapshot();
 const calls=[];
 try{
  for(const [width,role] of [[320,'super_admin'],[390,'owner'],[768,'cashier'],[1280,'super_admin']]){
   const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);
   await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   p.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/reviewExhibitionStockCorrection'))calls.push(request.postDataJSON()?.data);});
   await p.goto('http://localhost:5175/?'+role);
   await p.getByText(/Showing 3 of 3 matching loaded invoices/).waitFor();
   await p.getByRole('textbox',{name:'Search sales'}).fill(reviewInvoice);
   await p.getByRole('button',{name:'Filters',exact:true}).click();
   if(role==='cashier'){assert.equal(await p.getByLabel('Select invoice for Exhibition review').count(),0);assert.equal(await p.getByText('Review incorrect Store billing',{exact:false}).count(),0);await p.close();continue;}
   await p.locator('input[aria-label="Select invoice for Exhibition review"]:visible').check();
   await p.locator('.sr-transfer-options summary').click();
   await p.getByRole('button',{name:'Review Exhibition replacement',exact:true}).click();
   const modal=p.getByRole('dialog',{name:'Review Exhibition invoice replacement'});
   await modal.getByText('Synthetic Exhibition',{exact:true}).waitFor();
   assert.match(await modal.innerText(),new RegExp(reviewInvoice.replace('/','\/')));
   assert.match(await modal.innerText(),/5 → 6/);assert.match(await modal.innerText(),/2 → 1/);assert.match(await modal.innerText(),/Verified prior transfer/);
   assert.match(await modal.innerText(),/Independent opening lot · not eligible/);assert.match(await modal.innerText(),/Independent opening receipt not verified/);assert.match(await modal.innerText(),/Inventory has only its initial movement; POS references that same movement/);assert.match(await modal.innerText(),/No recorded transfer ancestry for this lot/);assert.match(await modal.innerText(),/3 available/);assert.match(await modal.innerText(),/Not reserved/);assert.match(await modal.innerText(),/No changes are made/);assert.match(await modal.innerText(),/Original INV will remain in history/);
   if(role==='super_admin'){
     const confirm=modal.getByRole('button',{name:'Transfer',exact:true});
     assert.equal(await confirm.count(),1);assert.equal(await confirm.isEnabled(),true);
   }else assert.equal(await modal.getByRole('button',{name:/confirm|post|save|cancel invoice/i}).count(),0);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'replacement preview overflow '+width);
   await modal.getByRole('button',{name:'Close review'}).click();
   assert.equal(await p.getByRole('dialog',{name:'Review Exhibition invoice replacement'}).count(),0);
   if(width===1280){
     // Same lot across selected invoices: show aggregate destination after, not per-row after.
     await p.getByRole('textbox',{name:'Search sales'}).fill('INV-'+fy+'/00052');
     // Select all explicitly, then uncheck third by its visible invoice row; the first was already selected.
     for(const i of await p.locator('input[aria-label="Select invoice for Exhibition review"]:visible').all())await i.check();
     await p.getByRole('row').filter({hasText:thirdNo}).getByLabel('Select invoice for Exhibition review').uncheck();
     await p.getByRole('button',{name:'Review Exhibition replacement',exact:true}).click();
     await modal.getByText('Synthetic Exhibition',{exact:true}).waitFor();
     assert.match(await modal.innerText(),/5 → 7/);assert.match(await modal.innerText(),/2 → 0/);assert.doesNotMatch(await modal.innerText(),/2 → 1/);
     await modal.getByRole('button',{name:'Close review'}).click();
     await p.getByRole('row').filter({hasText:thirdNo}).getByLabel('Select invoice for Exhibition review').check();
     await p.getByRole('button',{name:'Review Exhibition replacement',exact:true}).click();
     await modal.getByText('Synthetic Exhibition',{exact:true}).waitFor();
     assert.match(await modal.innerText(),/Combined selected quantity exceeds available stock/);assert.match(await modal.innerText(),/2 available/);assert.doesNotMatch(await modal.innerText(),/2 → -1/);
     await modal.getByRole('button',{name:'Close review'}).click();
   }
   await p.close();
  }
 }finally{/* Browser and Vite close in enclosing finally. */}
 assert.equal(calls.length,5);assert.ok(calls.every(d=>d.eventId==='review-event'&&Object.keys(d).sort().join(',')==='eventId,invoices'));
 assert.ok(calls.slice(0,3).every(d=>JSON.stringify(d.invoices)===JSON.stringify([{saleId:'review-replacement',invoiceNo:reviewInvoice}])));
 assert.deepEqual(calls[3].invoices.map(i=>i.invoiceNo),[reviewInvoice,secondNo]);assert.deepEqual(calls[4].invoices.map(i=>i.invoiceNo),[reviewInvoice,secondNo,thirdNo]);
 assert.deepEqual(await snapshot(),before);for(const c of ['invoiceCancellationAudits','paidExhibitionReplacementReceipts','whatsappInvoiceOutbox','whatsappInvoiceOriginals'])assert.equal((await db.collection(c).get()).size,0);
 console.log('Replacement preview: 320/390/1280 management review over actual authenticated callable; 768 cashier denied, original invoice/sequence/stock/mirror unchanged.');
 // Multiple active events require an explicit exact scoped selection, never auto-pick.
 const baseEvent=(await db.doc('exhibitionEvents/review-event').get()).data();
 await db.doc('exhibitionEvents/review-event').update({stockScopeVersion:1});
 await db.doc('exhibitionEvents/other-review-event').set({...baseEvent,stockScopeVersion:1});
 const choicePage=await browser.newPage({viewport:{width:390,height:844}});choicePage.setDefaultTimeout(25000);
 const choices=[];choicePage.on('request',request=>{if(request.method()==='POST'&&request.url().includes('/reviewExhibitionStockCorrection'))choices.push(request.postDataJSON()?.data);});
 await choicePage.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await choicePage.goto('http://localhost:5175/?super_admin');
 await choicePage.getByText(/Showing 3 of 3 matching loaded invoices/).waitFor();
 await choicePage.getByRole('textbox',{name:'Search sales'}).fill(reviewInvoice);
 await choicePage.getByRole('button',{name:'Filters',exact:true}).click();
 await choicePage.locator('input[aria-label="Select invoice for Exhibition review"]:visible').check();
 await choicePage.locator('.sr-transfer-options summary').click();
 await choicePage.getByRole('button',{name:'Review Exhibition replacement',exact:true}).click();
 const choose=choicePage.getByRole('dialog',{name:'Review Exhibition invoice replacement'});
 const selector=choose.getByLabel('Destination exhibition');
 await selector.waitFor();
 assert.equal(await choose.getByRole('button',{name:'Review selected exhibition'}).isEnabled(),false);
 assert.equal(choices.length,0);
 await selector.selectOption('other-review-event');
 await choose.getByRole('button',{name:'Review selected exhibition'}).click();
 await choicePage.waitForFunction(()=>!document.querySelector('[role="status"]')?.textContent?.includes('Checking exact invoice'));
 assert.equal(choices.length,1);assert.equal(choices[0].eventId,'other-review-event');
 await choicePage.close();await db.doc('exhibitionEvents/review-event').set(baseEvent);await db.doc('exhibitionEvents/other-review-event').delete();
 // Separate single-invoice success using a complete, synthetic original snapshot.
 await db.doc('sales/review-replacement').update({customerId:null,customerName:'Walk-in Customer',customerMobile:'',customerState:'Karnataka',dueDate:'',items:[{...sale.items[0],sku:'CAP',unit:'pcs',unitPrice:900,gstRate:5,gstSnapshot:{...sale.gstSnapshot,taxType:'cgst_sgst'}}],gstSnapshot:{...sale.gstSnapshot,taxType:'cgst_sgst'}});
 const page=await browser.newPage({viewport:{width:1280,height:844}});page.setDefaultTimeout(25000);
 await page.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await page.goto('http://localhost:5175/?super_admin');await page.getByText(/Showing 3 of 3 matching loaded invoices/).waitFor();
 await page.getByRole('textbox',{name:'Search sales'}).fill(reviewInvoice);
 await page.getByRole('row').filter({hasText:reviewInvoice}).getByRole('button',{name:'View',exact:true}).click();
 await page.getByText('More actions',{exact:true}).click();
 await page.getByRole('button',{name:'Transfer to Exhibition',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Review Exhibition invoice replacement'});
 const confirm=dialog.getByRole('button',{name:'Transfer',exact:true});await confirm.waitFor();assert.equal(await confirm.isEnabled(),true);
 await confirm.click();
 await page.getByRole('status').filter({hasText:'cancelled and replaced by EX-'}).waitFor();
 const cancelled=(await db.doc('sales/review-replacement').get()).data();assert.equal(cancelled.status,'cancelled');
 const changed=(await db.doc('sales/'+cancelled.replacementSaleId).get()).data();assert.equal(changed.invoiceNo,'EX-'+fy+'/000513');assert.equal(changed.paidAmount,900);
 assert.equal((await db.doc('inventoryBatches/review-source').get()).get('remainingQty'),6);
 assert.equal((await db.doc('inventoryBatches/review-target').get()).get('remainingQty'),1);
 await page.close();
 console.log('Super Admin confirmed one eligible invoice over registered transport; invoice linked, original cancelled, paired stock and payment correct.');

}finally{await browser.close();await vite.close();}
