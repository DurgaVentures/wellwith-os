// Synthetic only. Run via the dedicated GitHub PR check, never against production.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {seedDeliveredDate,fakeOriginalProvider,fixturePhone,fixtureToken} from '../functions/test/deliveredInvoiceDate.fixture.mjs';
import {indiaSaleWindow,formatRegisterMoney} from '../src/modules/sales/salesRegisterMetrics.mjs';
const requireFunctions=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp}=requireFunctions('firebase-admin/app');
const {getAuth}=requireFunctions('firebase-admin/auth');
const {getFirestore,Timestamp}=requireFunctions('firebase-admin/firestore');
assert.equal(process.env.GCLOUD_PROJECT,'demo-sales-kpi');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId:'demo-sales-kpi'}),db=getFirestore(app),auth=getAuth(app);
for(const role of ['super_admin','cashier','owner']){
  await auth.createUser({uid:role,email:role+'@example.test',password:'synthetic-password'});
  await db.doc('users/'+role).set({role,status:'active',name:'Synthetic '+role});
}
await db.doc('businessSettings/invoice').set({legalName:'Synthetic business'});
const w=indiaSaleWindow();
const base={channel:'store',status:'completed',paymentMode:'Cash',paymentStatus:'paid',paidAmount:1,balanceDue:0,customerId:'fixture',customerName:'Synthetic customer',customerMobile:'9876543210',createdBy:'cashier',items:[{productId:'fixture',productName:'Fixture product',sku:'FIXTURE',quantity:1,unit:'pcs',unitPrice:1,lineTotal:1}],subtotal:1,total:1,currency:'INR'};
for(let start=0;start<502;start+=250){const batch=db.batch();for(let i=start;i<Math.min(502,start+250);i++)batch.set(db.doc('sales/old'+i),{...base,invoiceNo:'OLD/'+i,saleDate:w.monthStart,createdAt:new Date(Date.now()-86400000-i*1000)});await batch.commit();}
const day=[['store',100,'Cash',100,0],['exhibition',200,'UPI',200,0],['online',300,'Split',300,0],['exhibition',500,'COD',0,500],['b2b',50,'Bank transfer',50,0]];
for(const [i,[channel,total,paymentMode,paidAmount,balanceDue]] of day.entries()){await db.doc('sales/today'+i).set({...base,invoiceNo:'CURRENT/'+i,saleDate:w.today,createdAt:new Date(Date.now()-i*1000),channel,total,subtotal:total,paymentMode,paidAmount,balanceDue,paymentStatus:paidAmount===0?'unpaid':'paid',...(paymentMode==='Split'?{paymentBreakdown:[{method:'Cash',amount:100},{method:'Card',amount:200}]}:{})});}
await db.doc('sales/cancelled').set({...base,invoiceNo:'CANCELLED',saleDate:w.today,createdAt:new Date(),status:'cancelled',total:888});
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5175,strictPort:true},plugins:[{name:'sales-metrics-emulator',enforce:'pre',transform(source,id){if(id.endsWith('/AppShell.svelte'))return source.replace("$state('dashboard')","$state('sales')");if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});`;if(id.endsWith('/services/firebase/client.ts'))return `import {initializeApp} from 'firebase/app';import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';import {getFunctions,connectFunctionsEmulator} from 'firebase/functions';export const app=initializeApp({projectId:'demo-sales-kpi',apiKey:'demo-key'}),db=getFirestore(app),auth=getAuth(app),functions=getFunctions(app,'asia-south1'),hasConfig=true;connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});connectFirestoreEmulator(db,'127.0.0.1',8080);connectFunctionsEmulator(functions,'127.0.0.1',5001);await signInWithEmailAndPassword(auth,(location.search.includes('cashier')?'cashier':location.search.includes('owner')?'owner':'super_admin')+'@example.test','synthetic-password');`; }},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 const firstDay=w.monthStart===w.today;
 for(const [width,role] of [[320,'super_admin'],[390,'cashier'],[768,'super_admin'],[1280,'super_admin']]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);
  await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5175/?'+role);
  const rows=width<=1000?p.locator('.sr-mobile-sale-row'):p.locator('.sr-table tbody tr');
  await rows.first().waitFor();
  const kpi=p.getByRole('region',{name:'Today and this month sales'});
  await kpi.getByText(formatRegisterMoney(165200),{exact:true}).last().waitFor();
  assert.ok((await kpi.innerText()).includes(formatRegisterMoney((firstDay?1652:1150)*100)));
  await p.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
  assert.equal(await rows.count(),50);
  const controls=p.getByRole('navigation',{name:'Sales channels'});
  await controls.getByRole('button',{name:'Exhibition',exact:true}).click();
  assert.equal(await rows.count(),2);
  assert.match(await kpi.innerText(),/₹700/);
  const split=p.getByRole('region',{name:"Today's payment split"});
  assert.ok((await split.innerText()).includes('₹200'));
  assert.ok((await split.innerText()).includes('₹500'));
  await controls.getByRole('button',{name:'Online',exact:true}).click();
  assert.equal(await rows.count(),1);
  assert.match(await kpi.innerText(),/₹300/);
  assert.ok((await split.innerText()).includes('₹100'));
  assert.ok((await split.innerText()).includes('₹200'));
  await controls.getByRole('button',{name:'All',exact:true}).click();
  assert.match(await kpi.innerText(),/₹1,652/);
  await p.getByRole('button',{name:/Show more invoices/}).click();
  assert.equal(await rows.count(),100);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'viewport overflow '+width);
  await rows.nth(30).scrollIntoViewIfNeeded();const box=await kpi.boundingBox();assert.ok(box&&box.y>=0&&box.y<150,'period summary not pinned at '+width+': '+box?.y);
  console.log(width+'px '+role+': complete month >500, 50-row initial rendering, split tender and responsive channel filter passed.');
  await p.close();
 }
 assert.equal((await db.collection('sales').get()).size,508);
 if(w.monthStart!==w.today){
   const issue=Timestamp.now(),priorDay=new Date(Date.parse(w.today)-86400000).toISOString().slice(0,10);
   await db.doc('sales/date-correction-fixture').set({...base,invoiceNo:'DATE/FIXTURE',saleDate:w.today,invoiceIssueDate:w.today,createdAt:issue,invoiceIssuedAt:issue,transactionChannel:'store',paymentMode:'UPI'});
   await db.doc('inventoryMovements/date-fixture').set({productId:'fixture',batchId:'fixture',type:'sales_out',sourceType:'pos_sale',sourceId:'date-correction-fixture',referenceNo:'DATE/FIXTURE',movementDate:w.today,quantity:1,createdAt:issue});
   const disabledRelease={enabled:false,booksReady:false,adjustedReturnsReady:false};
   await db.doc('invoiceCorrectionRelease/current').set(disabledRelease);
   const period=w.today.slice(0,7),auditId='1'.repeat(64);
   const gate={period,status:'open',taxOpen:true,accountingOpen:true,auditId,updatedBy:'owner'};
   await db.doc('invoiceCorrectionPeriods/'+period).set(gate);
   await db.doc('invoiceCorrectionPeriodHistory/'+auditId).set({actor:'owner',after:gate,reason:'Synthetic open accounting and GST period'});
   const {correctInvoice}=await import('../functions/lib/sales/correctInvoice.js');
   const express=requireFunctions('express');
   const transport=express().use(express.json()).all('/demo-sales-kpi/asia-south1/correctInvoice',correctInvoice).listen(5001,'127.0.0.1');
   try {
     const p=await browser.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(25000);
     await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
     await p.goto('http://localhost:5175/?owner');
     await p.getByRole('button',{name:/^DATE\/FIXTURE /}).click();
     await p.getByText('More actions',{exact:true}).click();
     await p.getByRole('button',{name:'Correct actual sale date',exact:true}).click();
     const modal=p.getByRole('dialog',{name:'Correct actual sale date'});
     await modal.getByLabel('Correct actual sale date').fill(priorDay);
     await modal.getByLabel('Correction reason').fill('Synthetic business date correction');
     await modal.getByLabel(/I confirm this is the actual date/).check();
     assert.equal(await modal.getByRole('button',{name:'Confirm date correction'}).isEnabled(),false);
     await modal.getByLabel(/As Owner, I authorize only/).check();
     await modal.getByRole('button',{name:'Confirm date correction'}).click();
     await p.getByText(/Actual sale date corrected on DATE\/FIXTURE/).waitFor();
     const corrected=(await db.doc('sales/date-correction-fixture').get()).data();
     assert.equal(corrected.saleDate,priorDay);
     assert.deepEqual((await db.doc('invoiceCorrectionRelease/current').get()).data(),disabledRelease);
     assert.equal((await db.doc('invoiceDateCorrectionApprovals/'+corrected.saleDateCorrectionId).get()).data().consumed,true);
     await p.getByRole('button',{name:/^DATE\/FIXTURE /}).click();
     const detail=p.getByRole('dialog',{name:'Sale details'});
     assert.match(await detail.innerText(),/actual sale/);assert.match(await detail.innerText(),/Recorded \/ issued/);
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
     await p.close();
     console.log('390px owner real Sales Register date correction, payment/issue retained and actual day displayed.');
   }finally{await new Promise(resolve=>transport.close(resolve));}
   const f=await seedDeliveredDate(db,'browser-sent-date','owner');
   process.env.WHATSAPP_ACCESS_TOKEN=fixtureToken;process.env.WHATSAPP_PHONE_NUMBER_ID=fixturePhone;
   const {manageWhatsAppInvoiceDelivery}=await import('../functions/lib/whatsapp/invoiceConsentCallable.js');
   const savedFetch=globalThis.fetch,providerCalls=[];
   globalThis.fetch=async (url,opts)=>/^http:\/\/127\.0\.0\.1:/.test(String(url))?savedFetch(url,opts):fakeOriginalProvider(f,'ok',providerCalls)(url,opts);
   const deliveredTransport=express().use(express.json()).all('/demo-sales-kpi/asia-south1/correctInvoice',correctInvoice)
     .all('/demo-sales-kpi/asia-south1/manageWhatsAppInvoiceDelivery',manageWhatsAppInvoiceDelivery).listen(5001,'127.0.0.1');
   try{
     const p=await browser.newPage({viewport:{width:390,height:844}});p.setDefaultTimeout(25000);
     await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
     await p.goto('http://localhost:5175/?owner');
     await p.getByRole('button',{name:new RegExp('^'+f.invoiceNo+' ')}).click();
     await p.getByText('More actions',{exact:true}).click();
     await p.getByRole('button',{name:'Correct actual sale date',exact:true}).click();
     const modal=p.getByRole('dialog',{name:'Correct actual sale date'});
     await modal.getByRole('button',{name:'Review delivered invoice adjustment',exact:true}).click();
     await modal.getByText(/Delivered original PDF verified/).waitFor();
     assert.equal((await f.archiveRef.get()).exists,false);
     await modal.getByLabel('Correct actual sale date').fill(priorDay);
     await modal.getByLabel('Correction reason').fill('Synthetic delivered invoice date-only mistake');
     await modal.getByLabel(/I confirm this is the actual date/).check();
     await modal.getByLabel(/As Owner, I authorize only/).check();
     assert.equal(await modal.getByRole('button',{name:'Confirm date correction'}).isEnabled(),false);
     await modal.getByLabel(/I confirm the original delivered PDF stays unchanged/).check();
     await modal.getByRole('button',{name:'Confirm date correction'}).click();
     await p.getByText(/Original delivered PDF preserved; no message sent/).waitFor();
     assert.equal((await f.saleRef.get()).data().saleDate,priorDay);
     assert.deepEqual((await f.archiveRef.get()).data().bytes,f.pdf);
     assert.equal(providerCalls.length,4);assert.ok(providerCalls.every(x=>x.method==='GET'));
     assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
     await p.close();
     console.log('390px Owner delivered invoice adjustment: original PDF verified and privately archived, exact third attestation, no resend.');
   }finally{globalThis.fetch=savedFetch;await new Promise(resolve=>deliveredTransport.close(resolve));}
 }

}finally{await browser.close();await vite.close();}
