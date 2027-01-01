// Synthetic only. Run via the dedicated GitHub PR check, never against production.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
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
for(const role of ['super_admin','cashier','owner','hr']){
  await auth.createUser({uid:role,email:role+'@example.test',password:'synthetic-password'});
  await db.doc('users/'+role).set({role,status:'active',name:'Synthetic '+role});
}
await db.doc('businessSettings/invoice').set({legalName:'Synthetic business'});
const w=indiaSaleWindow();
const base={channel:'store',status:'completed',paymentMode:'Cash',paymentStatus:'paid',paidAmount:1,balanceDue:0,customerId:'fixture',customerName:'Synthetic customer',customerMobile:'9876543210',createdBy:'cashier',items:[{productId:'fixture',productName:'Fixture product',sku:'FIXTURE',quantity:1,unit:'pcs',unitPrice:1,lineTotal:1}],subtotal:1,total:1,currency:'INR'};
for(let start=0;start<502;start+=250){const batch=db.batch();for(let i=start;i<Math.min(502,start+250);i++)batch.set(db.doc('sales/old'+i),{...base,invoiceNo:'OLD/'+i,saleDate:w.monthStart,createdAt:new Date(Date.now()-86400000-i*1000)});await batch.commit();}
const day=[['store',100,'Cash',100,0],['exhibition',200,'UPI',200,0],['online',300,'Split',300,0],['exhibition',500,'COD',0,500],['b2b',50,'Bank transfer',50,0]];
for(const [i,[channel,total,paymentMode,paidAmount,balanceDue]] of day.entries()){await db.doc('sales/today'+i).set({...base,invoiceNo:i===0?'INV-2026-27/000999':'CURRENT/'+i,saleDate:w.today,createdAt:new Date(Date.now()-i*1000),channel,total,subtotal:total,paymentMode,paidAmount,balanceDue,paymentStatus:paidAmount===0?'unpaid':'paid',...(paymentMode==='Split'?{paymentBreakdown:[{method:'Cash',amount:100},{method:'Card',amount:200}]}:{})});}
await db.doc('sales/cancelled').set({...base,invoiceNo:'CANCELLED',saleDate:w.today,createdAt:new Date(),status:'cancelled',total:888});
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5175,strictPort:true},plugins:[{name:'sales-metrics-emulator',enforce:'pre',transform(source,id){if(id.endsWith('/AppShell.svelte'))return source.replace("$state('dashboard')","$state('sales')");if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});`;if(id.endsWith('/modules/sales/SalesRegister.svelte'))return source.replace('getDocsFromServer, onSnapshot,','getDocsFromServer as realRegisterGetDocs, onSnapshot as realRegisterOnSnapshot,').replace('  type SaleItem = {',`  function onSnapshot(q:any,options:any,next:any,error:any){
    return realRegisterOnSnapshot(q,options,snapshot=>{
      if(!snapshot.metadata.fromCache&&!snapshot.metadata.hasPendingWrites){
        (window as any).__repeatMetadataHead=()=>next(new Proxy(snapshot,{get(target,prop){return prop==='docChanges'?()=>[]:Reflect.get(target,prop,target)}}));
      }
      next(snapshot);
    },error);
  }
  async function getDocsFromServer(q:any){
    const sequence=(window as any).__registerReadSequence??0;(window as any).__registerReadSequence=sequence+1;const result=await realRegisterGetDocs(q);const calls=((window as any).__registerReads??=[]);calls.push(result.size);
    if(location.search.includes('holdMonth')&&sequence===1)await new Promise<void>(resolve=>{(window as any).__releaseMonth=resolve;});
    if(result.size===100&&(window as any).__holdHistory){(window as any).__holdHistory=false;await new Promise<void>(resolve=>{(window as any).__releaseHistory=resolve;});}
    if(result.size===100&&(window as any).__failHistory){(window as any).__failHistory=false;throw new Error('Synthetic history server failure');}
    if(result.size===450&&(window as any).__holdOlder){(window as any).__holdOlder=false;await new Promise<void>(resolve=>{(window as any).__releaseOlder=resolve;});}
    return result;
  }
  type SaleItem = {`);if(id.endsWith('/services/firebase/client.ts'))return `import {initializeApp} from 'firebase/app';import {getAuth,connectAuthEmulator,signInWithEmailAndPassword} from 'firebase/auth';import {getFirestore,connectFirestoreEmulator,disableNetwork,enableNetwork} from 'firebase/firestore';import {getFunctions,connectFunctionsEmulator} from 'firebase/functions';export const app=initializeApp({projectId:'demo-sales-kpi',apiKey:'demo-key'}),db=getFirestore(app),auth=getAuth(app),functions=getFunctions(app,'asia-south1'),hasConfig=true;connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true});connectFirestoreEmulator(db,'127.0.0.1',8080);connectFunctionsEmulator(functions,'127.0.0.1',5001);(window).__fixtureRegister={offline:()=>disableNetwork(db),online:()=>enableNetwork(db),as:(role)=>signInWithEmailAndPassword(auth,role+'@example.test','synthetic-password')};await signInWithEmailAndPassword(auth,(location.search.includes('cashier')?'cashier':location.search.includes('owner')?'owner':'super_admin')+'@example.test','synthetic-password');`; }},svelte()]});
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
  await p.locator('.sr-totals-status .sr-read-fresh').nth(1).waitFor();
  const density=await p.evaluate(()=>{window.scrollTo(0,0);const visible=el=>el.getClientRects().length>0;const rows=[...document.querySelectorAll('.sr-mobile-sale-wrap,.sr-table tbody tr')].filter(visible);const nav=[...document.querySelectorAll('.mobile-bottom-nav')].find(visible);const cutoff=nav?Math.min(innerHeight,nav.getBoundingClientRect().top):innerHeight;return{firstTop:Math.round(rows[0]?.getBoundingClientRect().top??0),fullRows:rows.filter(r=>{const b=r.getBoundingClientRect();return b.top>=0&&b.bottom<=cutoff}).length,cutoff:Math.round(cutoff)};});
  const oldTop={320:690,390:698,768:719,1280:790}[width];
  console.log('DENSITY_CANDIDATE',JSON.stringify({width,...density,oldTop}));
  assert.ok(density.firstTop<=oldTop-110,'first invoice should gain at least 110px at '+width+': '+density.firstTop);
  if(width===390)assert.ok(density.fullRows>=2,'at least two full invoice rows should fit before bottom navigation');
  assert.equal(await p.locator('.sr-history-panel').count(),0,'inactive history must not take a content panel');
  const historyTrigger=p.getByRole('button',{name:'Search full invoice history',exact:true});
  const searchRow=p.locator('.sr-search-row'),historyBox=await historyTrigger.boundingBox(),searchBox=await searchRow.boundingBox();
  assert.ok(historyBox&&searchBox&&historyBox.width>=44&&historyBox.height>=44&&historyBox.y>=searchBox.y-1&&historyBox.y+historyBox.height<=searchBox.y+searchBox.height+1,'History tap target and search-row alignment');
  for(const target of [p.getByRole('button',{name:'Refresh sales register'}),p.getByRole('button',{name:/Filters/}),p.getByRole('button',{name:/Load older invoices/}),...await p.getByRole('navigation',{name:'Sales channels'}).getByRole('button').all()]){
    const size=await target.boundingBox();assert.ok(size&&size.width>=44&&size.height>=44,'overview control must retain 44px touch target');
  }
  if(width<=390)assert.equal((await p.evaluate(()=>window.__registerReads)).includes(100),false,'History must remain opt-in');
  const totalsDisclosure=p.locator('.sr-totals-status'),listDisclosure=p.locator('.sr-list-status');
  await totalsDisclosure.locator('.sr-read-fresh').nth(1).waitFor();
  assert.equal(await totalsDisclosure.locator('.sr-status-detail').isVisible(),false);
  const collapsed=await totalsDisclosure.boundingBox();assert.ok(collapsed&&collapsed.height<=55,'collapsed totals disclosure exceeds one compact touch row: '+collapsed?.height);
  await totalsDisclosure.locator('summary').click();
  assert.match(await totalsDisclosure.locator('.sr-status-detail').innerText(),/Today: Last verified.*IST/s);
  assert.match(await totalsDisclosure.locator('.sr-status-detail').innerText(),/Month: Last verified.*not a single atomic snapshot/s);
  await totalsDisclosure.locator('summary').click();
  assert.equal(await listDisclosure.locator('.sr-status-detail').isVisible(),false);
  await listDisclosure.locator('summary').click();assert.match(await listDisclosure.locator('.sr-status-detail').innerText(),/latest 500 verified invoices/);
  await listDisclosure.locator('summary').click();
  if(width<=1000){
    const invoice=p.locator('.sr-mobile-sale-main strong').filter({hasText:'INV-2026-27/000999'});
    assert.equal(await invoice.textContent(),'INV-2026-27/000999');
    assert.ok(await invoice.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'full invoice number clipped');
    const wa=p.getByRole('button',{name:'WhatsApp invoice INV-2026-27/000999',exact:true});const wb=await wa.boundingBox();
    assert.ok(wb&&wb.width>=44&&wb.height>=44,'WhatsApp tap target');
    const rowBox=await invoice.locator('../..').boundingBox(); console.log(width+'px compact disclosure '+Math.round(collapsed.height)+'px, invoice row '+Math.round(rowBox?.height??0)+'px');
    if(role==='super_admin')assert.equal(await p.locator('.sr-mobile-select').first().isVisible(),false);
  }
  await p.getByText(/Showing 50 of 50 matching loaded invoices/).waitFor();
  assert.equal(await p.locator('.export-button').isEnabled(),false);if(role==='super_admin')assert.equal(await rows.first().locator('..').locator('input[type=checkbox]').count()>0?await rows.first().locator('..').locator('input[type=checkbox]').first().isEnabled():false,false);
  await p.getByRole('button',{name:/Load older invoices/}).click();
  await p.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
  assert.equal(await rows.count(),50);
  if(width<=1000&&role==='super_admin'){
    await p.getByRole('button',{name:/Filters/}).click();
    const select=p.locator('.sr-mobile-select').first();assert.equal(await select.isVisible(),true);
    const sb=await select.boundingBox();assert.ok(sb&&sb.width>=44&&sb.height>=44,'transfer checkbox tap target');
    await select.click();assert.equal(await select.locator('input').isChecked(),true);
    await p.getByRole('button',{name:/Filters/}).click();assert.equal(await select.isVisible(),true,'selected invoice remains reachable');
    await select.click();assert.equal(await select.isVisible(),false,'unselected review control hides after closing Filters');
  }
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
 // Prove latest-head changes, independent day totals, deferred older reads, cache verification and role isolation.
 const live=await browser.newPage({viewport:{width:390,height:844}});live.setDefaultTimeout(30000);
 await live.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await live.goto('http://127.0.0.1:5175/?super_admin'+(firstDay?'':'&holdMonth'));
 const liveRows=live.locator('.sr-mobile-sale-row'),liveKpi=live.getByRole('region',{name:'Today and this month sales'});
 await liveRows.first().waitFor();await liveKpi.getByText(formatRegisterMoney((firstDay?1652:1150)*100),{exact:true}).first().waitFor();
 assert.equal(await liveRows.count(),50);if(!firstDay){assert.ok((await liveKpi.innerText()).includes('—'));
 assert.match(await live.locator('.sr-totals-status .sr-read-badge').nth(1).innerText(),/Loading/);
 assert.equal(await live.locator('.sr-totals-status .sr-read-badge').nth(1).evaluate(el=>el.classList.contains('sr-read-fresh')),false);
 await live.waitForFunction(()=>typeof window.__releaseMonth==='function');
 assert.equal((await live.evaluate(()=>window.__registerReads)).includes(450),false,'older read must not start before demand');
 await live.evaluate(()=>window.__releaseMonth());}
 await liveKpi.getByText(formatRegisterMoney(165200),{exact:true}).last().waitFor();
 assert.equal((await live.evaluate(()=>window.__registerReads)).includes(450),false);
 // Same already-verified head, metadata-only notifications must not restart
 // either financial query. This fixture has 508 invoice documents.
 const readsBeforeMetadata=await live.evaluate(()=>window.__registerReads.reduce((n,x)=>n+x,0));
 await live.evaluate(()=>{for(let i=0;i<10;i++)window.__repeatMetadataHead();});
 await live.waitForTimeout(850);
 assert.equal(await live.evaluate(()=>window.__registerReads.reduce((n,x)=>n+x,0)),readsBeforeMetadata,'identical verified metadata must not reread today');
 assert.equal(await live.locator('.sr-totals-status .sr-read-fresh').count(),2,'identical head must keep both verified summary badges');
 console.log('Synthetic metadata burst: unchanged 10 server head callbacks, zero additional document query results.');
 await live.evaluate(()=>window.__holdOlder=true);
 await live.getByRole('textbox',{name:'Search sales'}).fill('OLD/100');
 await live.waitForFunction(()=>typeof window.__releaseOlder==='function');
 assert.equal(await live.locator('.export-button').isEnabled(),false);
 const newRef=db.doc('sales/live-insert');await newRef.set({...base,invoiceNo:'LIVE/INSERT',saleDate:w.today,createdAt:new Date(Date.now()+60000)});
 // A new head must invalidate the held cursor and issue a fresh older-page query.
 await live.waitForFunction(()=>window.__registerReads.filter(n=>n===450).length>=2);
 await live.getByRole('button',{name:/^OLD\/100 /}).first().waitFor();
 assert.equal(await liveRows.count(),1);
 await live.evaluate(()=>window.__releaseOlder());
 await live.getByRole('button',{name:/^OLD\/100 /}).click();
 const oldDetail=live.getByRole('dialog',{name:'Sale details'});
 await oldDetail.getByRole('button',{name:'View bill'}).waitFor();
 await live.waitForFunction(()=>!document.querySelector('.view-bill-button')?.disabled);
 await oldDetail.getByRole('button',{name:'Close invoice details'}).click();
 await live.getByRole('button',{name:/Filters/}).click();
 const exportButton=live.getByRole('button',{name:'Export CSV'});assert.equal(await exportButton.isEnabled(),true);
 const dl=live.waitForEvent('download');await exportButton.click();const downloaded=await dl;
 const csv=readFileSync(await downloaded.path(),'utf8');assert.match(csv,/OLD\/100/);assert.doesNotMatch(csv,/OLD\/101/);
 await live.getByRole('textbox',{name:'Search sales'}).fill('');
 await live.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
 await live.getByRole('button',{name:/^LIVE\/INSERT /}).waitFor();await live.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
 await newRef.update({paymentMode:'COD',paidAmount:1,balanceDue:0,paymentStatus:'paid'});
 const unclassified=live.locator('.sr-unclassified');await unclassified.locator('summary').getByText('₹1',{exact:true}).waitFor();
 assert.equal(await unclassified.locator('p').isVisible(),false);await unclassified.locator('summary').click();
 assert.match(await unclassified.locator('p').innerText(),/Unclassified collections ₹1.*deferred receipt methods are not inferred/);
 await unclassified.locator('summary').click();
 await newRef.update({status:'cancelled'});await live.getByRole('button',{name:/^LIVE\/INSERT /}).filter({hasText:'cancelled'}).waitFor();
 await newRef.delete();await live.getByRole('button',{name:/^LIVE\/INSERT /}).waitFor({state:'detached'});await live.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
 await live.evaluate(()=>window.__fixtureRegister.offline());await live.getByText(/Waiting for server confirmation/).first().waitFor();
 assert.equal(await live.locator('.export-button').isEnabled(),false);assert.equal(await liveRows.count(),50);
 assert.match(await live.locator('.sr-list-status .sr-read-badge').first().innerText(),/Stale/);
 assert.equal(await live.locator('.sr-totals-status .sr-read-fresh').count(),0);
 await live.evaluate(()=>window.__fixtureRegister.online());await live.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();
 await live.getByRole('button',{name:'Refresh sales register'}).click();await live.getByText(/Showing 50 of 500 matching loaded invoices/).waitFor();assert.equal(await liveRows.count(),50);
 await live.evaluate(()=>window.__fixtureRegister.as('hr'));await live.waitForFunction(()=>!document.querySelector('.sr-mobile-sale-row'));
 assert.equal(await liveRows.count(),0);assert.equal(await live.getByRole('region',{name:'Today and this month sales'}).count(),0);
 console.log('Synthetic reads: head 50; no older query until demand; month delayed independently of today; older 450 verified; live insertion/status correction/removal; offline then reverified, refresh and unauthorized account isolated.');
 await live.close();
 assert.equal((await db.collection('sales').get()).size,508);
 // Separate history-only fixtures have no dated/createdAt entry, so cannot be
 // silently found by the original latest-500 query or change its financial KPIs.
 await db.doc('sales/zz-history-legacy-1').set({...base,invoiceNo:'HISTORY/ONLY',customerName:'Undated legacy invoice'});
 await db.doc('sales/zz-history-legacy-2').set({...base,invoiceNo:'HISTORY/ONLY',customerName:'Distinct duplicate-number record',status:'cancelled'});
 await db.doc('sales/zz-history-legacy-broken').set({...base,invoiceNo:'HISTORY/ONLY',items:[null]});
 try{
  for(const [width,role] of [[320,'super_admin'],[390,'cashier'],[768,'super_admin'],[1280,'super_admin']]){
   const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
   await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   await p.goto('http://127.0.0.1:5175/?'+role);
   await p.getByRole('textbox',{name:'Search sales'}).fill('HISTORY/ONLY');
   await p.getByText('No sales found in latest 500',{exact:true}).waitFor();
   const start=p.getByRole('button',{name:'Search full invoice history',exact:true});
   assert.equal((await p.evaluate(()=>window.__registerReads)).includes(100),false,'no hidden history read');
   const panel=p.locator('.sr-history-panel');
   if(width===320){
    await p.evaluate(()=>window.__holdHistory=true);
    await start.focus();await start.press('Enter');await p.waitForFunction(()=>typeof window.__releaseHistory==='function');
    await panel.getByRole('button',{name:'Cancel / clear'}).click();
    await p.evaluate(()=>window.__releaseHistory());
    await start.waitFor();
    assert.equal(await panel.locator('.sr-history-row').count(),0);
    await p.evaluate(()=>window.__failHistory=true);
    await start.click();await panel.getByText(/Partial search · Synthetic history server failure/).waitFor();
    assert.equal(await panel.getByRole('button',{name:'Continue search'}).isEnabled(),false);
    await panel.getByRole('button',{name:'Retry page'}).click();
   }else await start.click();
   for(let n=100;n<=500;n+=100){
    await panel.getByText(new RegExp('Partial search · more records available · '+n+' examined')).waitFor();
    assert.equal(await panel.locator('.sr-history-row').count(),0);
    await panel.getByRole('button',{name:'Continue search'}).click();
   }
   await panel.getByText(/Search reached the end · 511 examined · 2 matching this page/).waitFor();
   assert.equal(await panel.locator('.sr-history-row').count(),2);
   assert.match(await panel.innerText(),/not a single atomic snapshot/);
   assert.match(await panel.innerText(),/1 records could not be evaluated. Results are incomplete/);
   assert.match(await panel.innerText(),/Undated legacy invoice/);
   assert.match(await panel.innerText(),/Distinct duplicate-number record/);
   assert.equal(await panel.getByRole('button',{name:'Continue search'}).isEnabled(),false);
   assert.equal(await p.locator('.export-button').isEnabled(),false,'history does not widen register CSV');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'history overflow '+width);
   await panel.locator('.sr-history-row').first().click();
   const detail=p.getByRole('dialog',{name:'Sale details'});await detail.getByRole('button',{name:'View bill'}).waitFor();
   await p.waitForFunction(()=>!document.querySelector('.view-bill-button')?.disabled);
   assert.match(await detail.innerText(),/Undated legacy invoice/);
   assert.equal(await detail.getByRole('button',{name:'Transfer to Exhibition'}).count(),0,'must not use historic row in latest-500 transfer selection');
   await detail.getByRole('button',{name:'Close invoice details'}).click();
   await panel.getByRole('button',{name:'Previous page'}).click();await panel.getByText(/500 examined/).waitFor();
   assert.equal(await panel.locator('.sr-history-row').count(),0);
   await p.getByRole('textbox',{name:'Search sales'}).fill('different filter');await start.waitFor();
   assert.equal(await panel.locator('.sr-history-row').count(),0);
   if(width===390){
    await p.evaluate(()=>window.__holdHistory=true);await start.click();await p.waitForFunction(()=>typeof window.__releaseHistory==='function');
    await p.evaluate(()=>window.__fixtureRegister.as('hr'));await p.waitForFunction(()=>!document.querySelector('.sr-history-panel'));
    await p.evaluate(()=>window.__releaseHistory());assert.equal(await p.locator('.sr-history-row').count(),0);
   }
   console.log(width+'px '+role+': bounded historical pages reach undated duplicates beyond 500, live filter invalidation, preserved current CSV and exact detail.');
   await p.close();
  }
 }finally{await db.doc('sales/zz-history-legacy-1').delete();await db.doc('sales/zz-history-legacy-2').delete();await db.doc('sales/zz-history-legacy-broken').delete();}

 // Long amounts, customer and invoice text must fit the compact overview without truncation.
 const huge=db.doc('sales/dense-amount-fixture');
 const hugeValue=123456789.99,longInvoice='INV-2026-27/12345678901234567890',longCustomer='Synthetic Customer With A Very Long Full Name That Must Wrap';
 await huge.set({...base,invoiceNo:longInvoice,customerName:longCustomer,saleDate:w.today,createdAt:new Date(Date.now()+120000),total:hugeValue,subtotal:hugeValue,paidAmount:hugeValue});
 try{
  for(const width of [320,390,768,1280]){
   const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
   await p.route('**/*',r=>['localhost','127.0.0.1'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
   await p.goto('http://127.0.0.1:5175/?super_admin');
   await p.locator('.sr-totals-status .sr-read-fresh').nth(1).waitFor();
   const visibleInvoice=width<=1000?p.locator('.sr-mobile-sale-main strong').filter({hasText:longInvoice}):p.locator('.sr-table td strong').filter({hasText:longInvoice});
   await visibleInvoice.waitFor();assert.equal(await visibleInvoice.textContent(),longInvoice);
   assert.ok(await p.getByText(longCustomer,{exact:true}).first().count()>0);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'long value viewport overflow '+width);
   for(const amount of await p.locator('.sr-kpi-value strong,.sr-tender-grid b').all()){
    assert.ok(await amount.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'long money clipped '+width);
   }
   await p.close();
  }
 }finally{await huge.delete();}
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
