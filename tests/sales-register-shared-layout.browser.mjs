// Synthetic shared Sales Register UI validation. Never connect to production.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {indiaSaleWindow,formatRegisterMoney} from '../src/modules/sales/salesRegisterMetrics.mjs';
const requireFunctions=createRequire(new URL('../functions/package.json',import.meta.url));
const {initializeApp,deleteApp}=requireFunctions('firebase-admin/app');
const {getAuth}=requireFunctions('firebase-admin/auth');
const {getFirestore}=requireFunctions('firebase-admin/firestore');
const project='demo-sales-shared-layout';
assert.equal(process.env.GCLOUD_PROJECT,project);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9099');
const app=initializeApp({projectId:project}),db=getFirestore(app),auth=getAuth(app);
const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
const legacy=new Set(['super_admin','owner','manager','cashier','accounts']);
const widths=[320,375,390,430,768,1280],secret='FORBIDDEN-SAFE-CUSTOMER',mobile='9876543210';
const windowDates=indiaSaleWindow(),today=windowDates.today;
const older=new Date(Date.parse(today+'T00:00:00Z')-86400000).toISOString().slice(0,10);
const fixtures=[
 {invoiceNo:'INV-2026-27/000991',channel:'store',paymentMode:'Cash',status:'completed',total:100,saleDate:today},
 {invoiceNo:'EX-2026-27/000992',channel:'exhibition',paymentMode:'UPI',status:'completed',total:200,saleDate:today},
 {invoiceNo:'ONL-2026-27/000993',channel:'online',paymentMode:'Split',status:'completed',total:300,saleDate:today,paymentBreakdown:[{method:'Cash',amount:100},{method:'Card',amount:200}]},
 {invoiceNo:'B2B-2026-27/000994',channel:'b2b',paymentMode:'Bank transfer',status:'completed',total:50,saleDate:today},
 {invoiceNo:'INV-2026-27/000995',channel:'store',paymentMode:'Cash',status:'cancelled',total:888,saleDate:today},
 {invoiceNo:'INV-2026-27/000996',channel:'store',paymentMode:'Cash',status:'completed',total:25,saleDate:older}
];
try{
 for(const role of roles){
  await auth.createUser({uid:role,email:role+'@example.test',password:'synthetic-password'});
  await auth.setCustomUserClaims(role,{role});
  await db.doc('users/'+role).set({role,status:'active',name:'Synthetic '+role});
 }
 await db.doc('businessSettings/invoice').set({legalName:'Synthetic business'});
 for(const [i,row] of fixtures.entries())await db.doc('sales/private-raw-id-'+i).set({
  customerName:secret,customerMobile:mobile,customerAddress:'FORBIDDEN-ADDRESS',customerGstin:'FORBIDDEN-GSTIN',customerId:'FORBIDDEN-PRIVATE-ID',
  items:[{productId:'private-product-id',productName:'FORBIDDEN-PRODUCT',sku:'PRIVATE-SKU',quantity:1,unitPrice:row.total,lineTotal:row.total,unitCost:89.01}],
  paymentTerminal:{transactionReference:'FORBIDDEN-PAYMENT-REF'},currency:'INR',createdBy:'cashier',subtotal:row.total,
  createdAt:new Date(Date.now()-(row.saleDate===today?i*1000:86400000)),paidAmount:row.status==='completed'?row.total:0,balanceDue:0,paymentStatus:'paid',...row
 });
 const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5178,strictPort:true},plugins:[
  {name:'shared-sales-layout-emulator',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});`;
   if(id.endsWith('/services/firebase/client.ts'))return `import {initializeApp} from 'firebase/app';import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';import {getFirestore,connectFirestoreEmulator} from 'firebase/firestore';import {getFunctions,connectFunctionsEmulator} from 'firebase/functions';export const app=initializeApp({projectId:'demo-sales-shared-layout',apiKey:'demo-key'}),db=getFirestore(app),auth=getAuth(app),functions=getFunctions(app,'asia-south1'),hasConfig=true;connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});connectFirestoreEmulator(db,'127.0.0.1',8080);connectFunctionsEmulator(functions,'127.0.0.1',5001);await signInWithEmailAndPassword(auth,(new URL(location.href).searchParams.get('role')||'hr')+'@example.test','synthetic-password');`;
   if(id.endsWith('/modules/sales/SalesRegister.svelte')){
    const names=['getDoc','getDocFromServer','getDocs','getDocsFromServer','onSnapshot'];
    let out=source;
    // This only instruments the register's own reads, not unrelated shell badges.
    for(const name of names)out=out.replace(new RegExp('\\b'+name+'(?=\\s*[,}])'),name+' as fixtureRaw'+name);
    const wrappers=names.map(name=>`function ${name}(q:any,...args:any[]){let path='';try{path=String(q.path??q._query?.path?.canonicalString?.()??q._query?.path?.toString?.()??'');}catch{};if(path==='sales'||path.startsWith('sales/'))(window as any).__sharedRawSaleReads=((window as any).__sharedRawSaleReads??0)+1;return (fixtureRaw${name} as any)(q,...args);}`).join('\n');
    return out.replace('  type SaleItem = {',wrappers+'\n  type SaleItem = {');
   }
  }},svelte()]});
 await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 try{
  async function open(role,width=390){
   const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(35000);
   await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   const payloads=[];p.on('response',async response=>{if(response.url().includes('/readGeneralSalesRegister')&&response.ok())try{payloads.push(JSON.stringify(await response.json()));}catch{}});
   await p.goto('http://127.0.0.1:5178/?role='+role);
   await p.locator('.workspace-sub-link[title="Sales register"]').waitFor({state:'attached'});
   await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'sales'}})));
   await p.getByRole('heading',{name:'Sales Register',exact:true}).waitFor();
   await p.locator('.sr-mobile-sale-row,.sr-table tbody tr').filter({hasText:fixtures[0].invoiceNo}).first().waitFor({state:'attached'});
   return {p,payloads};
  }
  function rows(p,width){return width<=1000?p.locator('.sr-mobile-sale-row'):p.locator('.sr-table tbody tr');}
  async function layout(p,width,role){
   await p.setViewportSize({width,height:844});await p.evaluate(()=>window.scrollTo(0,0));
   const list=rows(p,width);await list.first().waitFor();
   const channels=p.getByRole('navigation',{name:'Sales channels'});
   for(const label of ['All','Store','Exhibition','B2B','Online']){
    const b=channels.getByRole('button',{name:label,exact:true});assert.ok(await b.isVisible(),role+' '+width+' '+label);
    const box=await b.boundingBox();assert.ok(box&&box.width>=40&&box.height>=40,'Channel tap target '+role+' '+width);
   }
   assert.equal(await p.getByRole('region',{name:'Today and this month sales'}).count(),1);
   await p.getByRole('region',{name:'Today and this month sales'}).getByText(formatRegisterMoney(65000),{exact:true}).first().waitFor();
   const expectedMonth=today.slice(0,7)===older.slice(0,7)?67500:65000;
   await p.getByRole('region',{name:'Today and this month sales'}).getByText(formatRegisterMoney(expectedMonth),{exact:true}).last().waitFor();
   assert.equal(await p.getByRole('region',{name:"Today's payment split"}).count(),1);
   assert.ok(await p.getByRole('textbox',{name:'Search sales'}).isVisible());
   assert.ok(await p.getByRole('button',{name:/Filters/}).isVisible());
   assert.ok(await p.getByRole('button',{name:'Refresh sales register'}).isVisible());
   assert.equal(await p.locator('.sr-list-status').count(),1);
   assert.equal(await p.getByRole('button',{name:'Operational invoices',exact:true}).count(),0,'No second register tab');
   assert.equal(await p.getByRole('button',{name:'General sales',exact:true}).count(),0,'No second register tab');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Viewport overflow '+role+' '+width);
   if(!legacy.has(role)){
    assert.doesNotMatch((await p.locator('.page-content').textContent())??'',/FORBIDDEN|9876543210|PRIVATE-SKU|private-raw-id/);
    assert.equal(await p.getByRole('button',{name:/WhatsApp invoice|View bill|Edit invoice|Delete invoice|Cancel invoice|Review Exhibition replacement/i,includeHidden:true}).count(),0,'Sensitive actions absent '+role);
    for(const control of await p.locator('.view-button,.export-button,.sr-mobile-sale-row').all())assert.equal(await control.isDisabled(),true,'Protected placeholder must be disabled '+role);
    assert.match(await p.locator('.page-content').innerText(),/Restricted/,'Restricted customer fields visibly labelled');
    assert.equal(await p.getByRole('dialog',{name:'Sale details'}).count(),0);
    assert.equal(await p.evaluate(()=>window.__sharedRawSaleReads??0),0,'Safe mode must not query raw sales');
   } else {
    assert.match(await p.locator('.page-content').innerText(),new RegExp(secret),'Legacy layout retains existing private invoice details');
   }
  }
  for(const role of roles){
   const {p,payloads}=await open(role);
   for(const width of widths)await layout(p,width,role);
   // All roles have the same filters and searchable invoice numbers.
   await p.setViewportSize({width:390,height:844});
   const list=rows(p,390),channels=p.getByRole('navigation',{name:'Sales channels'});
   await channels.getByRole('button',{name:'Exhibition',exact:true}).click();
   await list.filter({hasText:fixtures[1].invoiceNo}).waitFor();
   await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===1);
   assert.match(await p.getByRole('region',{name:'Today and this month sales'}).innerText(),/₹200/);
   await channels.getByRole('button',{name:'All',exact:true}).click();
   await p.getByRole('button',{name:/Filters/}).click();
   await p.getByRole('combobox',{name:'Payment mode'}).selectOption({label:'Cash'});
   await list.filter({hasText:fixtures[0].invoiceNo}).waitFor();
   await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===3);
   await p.getByRole('combobox',{name:'Status'}).selectOption('cancelled');
   await list.filter({hasText:fixtures[4].invoiceNo}).waitFor();
   await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===1);
   await p.getByRole('button',{name:'Clear filters'}).click();
   await p.locator('.sr-dates input[type=date]').nth(0).fill(older);
   await p.locator('.sr-dates input[type=date]').nth(1).fill(older);
   await list.filter({hasText:fixtures[5].invoiceNo}).waitFor();
   await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===1);
   await p.getByRole('button',{name:'Clear filters'}).click();
   await p.getByRole('textbox',{name:'Search sales'}).fill(fixtures[0].invoiceNo);
   await list.filter({hasText:fixtures[0].invoiceNo}).waitFor();
   await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===1);
   if(!legacy.has(role)){
    await p.getByRole('textbox',{name:'Search sales'}).fill(secret);
    await p.waitForFunction(()=>document.querySelectorAll('.sr-mobile-sale-row').length===0);
    await p.getByRole('textbox',{name:'Search sales'}).fill('');
    await list.filter({hasText:fixtures[0].invoiceNo}).waitFor();
    await p.getByRole('textbox',{name:'Search sales'}).fill(fixtures[5].invoiceNo);
    await p.getByRole('button',{name:'Search invoice history',exact:true}).click();
    const historical=p.locator('.sr-history-row').filter({hasText:fixtures[5].invoiceNo});await historical.waitFor();
    assert.equal(await historical.isDisabled(),true,'Safe history details restricted');
    assert.doesNotMatch((await p.locator('.sr-history-panel').textContent())??'',/FORBIDDEN|9876543210|PRIVATE-SKU|private-raw-id/);
    await p.getByRole('button',{name:'Cancel / clear'}).click();
    assert.equal(await p.evaluate(()=>window.__sharedRawSaleReads??0),0);
    assert.ok(payloads.length>0,'Expected safe callable transport');
    assert.doesNotMatch(payloads.join(''),/FORBIDDEN|9876543210|PRIVATE-SKU|private-raw-id|unitCost|transactionReference|customerName|customerMobile/);
   } else {
    await list.filter({hasText:fixtures[0].invoiceNo}).click();
    await p.getByRole('dialog',{name:'Sale details'}).waitFor();
    await p.getByRole('button',{name:'Close invoice details'}).click();
   }
   console.log(role+': 6 viewport layout checks, channels, payment/status/date/number filters, '+(legacy.has(role)?'legacy invoice details preserved':'safe read-only projection')+' passed');
   await p.close();
  }
  // A live policy revocation must clear visible safe rows, not merely hide the nav.
  const {p}=await open('hr');
  const policy=db.doc('staffFeaturePolicies/user_hr'),signal=db.doc('staffFeaturePolicySignals/current');
  await db.runTransaction(async tx=>{tx.set(policy,{schemaVersion:1,kind:'user',target:'hr',role:'hr',values:{'sales.general_totals':false},revision:1});tx.set(signal,{revision:1});});
  await p.getByText('Totals are not enabled for this account.',{exact:true}).waitFor();
  await rows(p,390).first().waitFor();
  assert.doesNotMatch(await p.getByRole('region',{name:'Today and this month sales'}).innerText(),/₹650|₹675/);
  await db.runTransaction(async tx=>{tx.set(policy,{schemaVersion:1,kind:'user',target:'hr',role:'hr',values:{'sales.general':false,'sales.general_totals':true},revision:2});tx.set(signal,{revision:2});});
  await p.locator('.workspace-sub-link[title="Sales register"]').waitFor({state:'detached'});
  await p.waitForFunction(()=>!document.querySelector('.sr-mobile-sale-row'));
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'sales'}})));
  assert.equal(await rows(p,390).count(),0,'Direct access after revoke must not retain safe rows');
  await db.runTransaction(async tx=>{tx.set(policy,{schemaVersion:1,kind:'user',target:'hr',role:'hr',values:{},revision:3});tx.set(signal,{revision:3});});
  await p.locator('.workspace-sub-link[title="Sales register"]').waitFor({state:'attached'});
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'sales'}})));
  await rows(p,390).first().waitFor();
  assert.equal(await p.evaluate(()=>window.__sharedRawSaleReads??0),0);
  await p.close();
  assert.equal((await db.collection('sales').get()).size,fixtures.length,'UI test must not mutate invoice data');
  console.log('60 role × viewport layout checks, independent totals revocation, direct module denial and restored safe access passed.');
 }finally{await browser.close();await vite.close();}
}finally{await db.terminate();await deleteApp(app);}
