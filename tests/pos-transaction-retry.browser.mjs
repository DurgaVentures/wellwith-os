import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5220;
const fixtures=`
const roleParam=new URL(location.href).searchParams.get('role'),role=['telecaller','owner'].includes(roleParam)?roleParam:'cashier';
const scoped=new URL(location.href).searchParams.has('scoped'),sharedDrawer=new URL(location.href).searchParams.has('sharedDrawer');
const indiaDay=new Date().toLocaleDateString('en-CA',{timeZone:'Asia/Kolkata'});
const products=[{id:'p',name:'Synthetic retry bottle',sku:'RETRY-01',category:'Fixture',status:'active',unit:'pcs',retailPrice:750,onlinePrice:750,b2bPrice:750,purchaseCost:400,gstRate:5}];
const customers=[{id:'a',name:'First Fixture',mobile:'9000000001',status:'active',type:'retail',totalOrders:3}];
const locations=Object.fromEntries(['store','exhibition','online'].map(id=>[id,{id,type:id,status:'active'}]));
const stock=['store','exhibition','online'].map(warehouseId=>({id:'batch-'+warehouseId,productId:'p',batchNo:'SYN',remainingQty:warehouseId==='exhibition'&&new URL(location.href).searchParams.has('zeroExpoStock')?0:10,status:'active',warehouseId,warehouseType:warehouseId,...(warehouseId==='exhibition'?{exhibitionId:'fixture-event'}:{})}));
const datasets={users:[{id:'fixture',role,status:'active'}],products,customers,posStockBatches:stock.map(x=>({...x})),inventoryBatches:stock.map(x=>({...x})),businessSettings:[{id:'invoice',paymentMethods:['Cash','UPI','Card'],defaultPaymentMode:'UPI'},{id:'warehouseLocations',channelIsolation:{version:1,status:'active',b2bWarehouse:'store'},locations},{id:'crmAssignment'}],invoiceSequences:[],leads:role==='telecaller'?[{id:'pos_mobile_9000000001',name:'Hidden CRM lead',mobile:'9000000001',assignedToUid:'another-user',source:'POS Exhibition',stage:'follow_up'}]:[],exhibitionEvents:[{id:'fixture-event',eventName:'Fixture exhibition',startDate:indiaDay,endDate:indiaDay,venue:'Fixture',city:'Mangalore',state:'Karnataka',pincode:'575001',status:'active'}],posHeldBills:[],sales:[],inventoryMovements:[]};
if(scoped){datasets.exhibitionEvents[0]={...datasets.exhibitionEvents[0],stockScopeVersion:1,staffUids:['fixture']};datasets.exhibitionEvents.push({...datasets.exhibitionEvents[0],id:'fixture-event-b',eventName:'Second exhibition',city:'Udupi',staffUids:['other-staff']});for(const table of ['inventoryBatches','posStockBatches']){datasets[table].push({...datasets[table].find(x=>x.id==='batch-exhibition'),id:'batch-exhibition-b',remainingQty:7,exhibitionId:'fixture-event-b'},{...datasets[table].find(x=>x.id==='batch-exhibition'),id:'batch-exhibition-shared',remainingQty:30,exhibitionId:''});}datasets.exhibitionCashierControls=datasets.exhibitionEvents.map(e=>({id:e.id,eventId:e.id,status:'open',activeShiftId:'drawer-'+e.id}));datasets.cashierShifts=datasets.exhibitionEvents.map(e=>({id:'drawer-'+e.id,eventId:e.id,status:'open',cashierUid:sharedDrawer?'ajith-fixture':'fixture'}));datasets.exhibitionPosAttempts=[];}
let seq=0;const cloned=x=>JSON.parse(JSON.stringify(x));const find=r=>(datasets[r.table]??[]).find(d=>d.id===r.id);
export const collection=(_d,table)=>({table,filters:[]});export const doc=(_d,table,id)=>_d?.table&&table===undefined?{table:_d.table,id:'generated-'+(++seq)}:{table,id};
export const where=(field,op,value)=>({field,op,value});export const query=(r,...filters)=>({...r,filters});export const limit=(n)=>({n});
export const getDoc=async(r)=>{const v=find(r);if(sharedDrawer&&r.table==='cashierShifts')throw Object.assign(Error('Private shift unavailable to actor'),{code:'permission-denied'});if(role==='telecaller'&&r.table==='leads'&&v?.assignedToUid!=='fixture')throw Error('Missing or insufficient permissions.');return{id:r.id,ref:r,exists:()=>!!v,data:()=>cloned(v??{}),get:k=>v?.[k]};};export const getDocFromServer=getDoc;
export const getDocs=async(r)=>{const docs=(datasets[r.table]??[]).filter(d=>(r.filters??[]).every(f=>!f.field||f.op!=='=='||d[f.field]===f.value)).map(d=>({id:d.id,data:()=>cloned(d)}));return{docs,size:docs.length,empty:!docs.length};};export const getDocsFromServer=getDocs;
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{};};
export const serverTimestamp=()=>({seconds:1,nanoseconds:0});export const Timestamp={fromDate:v=>v,fromMillis:v=>({seconds:Math.floor(v/1000),nanoseconds:0})};export const connectFunctionsEmulator=()=>{};
const deny=async()=>{throw Error('Unexpected direct write in fixture')};export const addDoc=deny,deleteDoc=deny,setDoc=deny,updateDoc=deny;
const attempts=[];const commits=[];const calls=[];window.__retryFixture={attempts,commits,datasets,calls};
const runAttempt=async fn=>{const writes=[];const tx={get:getDoc,set:(ref,data,options)=>writes.push({kind:'set',ref,data:cloned(data),merge:!!options?.merge}),update:(ref,data)=>writes.push({kind:'update',ref,data:cloned(data)})};await fn(tx);return writes;};
export const runTransaction=async(_db,fn)=>{try{
 let writes=await runAttempt(fn);
 if(writes.some(w=>w.ref.table==='sales')){
  attempts.push(cloned(writes));
  // A competing counter update invalidates the first attempt. Firestore retries
  // the same callback; abandoned writes must never affect the committed state.
  const counter=writes.find(w=>w.ref.table==='invoiceSequences');find(counter.ref).lastNumber++;
  writes=await runAttempt(fn);attempts.push(cloned(writes));
 }
 for(const w of writes){const list=datasets[w.ref.table]??(datasets[w.ref.table]=[]);const index=list.findIndex(d=>d.id===w.ref.id);if(w.kind==='update'&&index<0)throw Error('Missing fixture update target '+w.ref.table);const row={...(w.kind==='update'||w.merge?list[index]??{}:{}),id:w.ref.id,...w.data};if(index<0)list.push(row);else list[index]=row;commits.push(cloned(w));}
 if(scoped&&writes.some(w=>w.ref.table==='sales')&&!window.__lostExpoResponse){window.__lostExpoResponse=true;throw Error('Synthetic response lost after committed invoice');}
}catch(e){window.__retryFixture.error=e.stack;throw e;}};
export const httpsCallable=(_f,name)=>async(payload)=>{
 calls.push({name,payload});
 if(name==='saveHeldPosBill'&&payload.action==='listForStaff')return {data:{bills:[]}};
 if(name==='manageExhibitionPosAttempt'&&scoped){
  if(payload.action==='status'){const attempt=datasets.exhibitionPosAttempts[0];return {data:attempt?{...attempt,attemptId:attempt.id}:{status:'none'}};}
  if(payload.action==='prepare'){const existing=datasets.exhibitionPosAttempts.find(x=>x.requestId===payload.requestId);if(existing)return {data:{...existing,attemptId:existing.id}};const v=payload.intent,a={id:'scope-attempt',attemptId:'scope-attempt',uid:'fixture',eventId:v.eventId,drawerId:v.drawerId,requestId:payload.requestId,status:'prepared',fingerprint:'f'.repeat(64),intent:cloned(v)};datasets.exhibitionPosAttempts.push(a);return {data:a};}
  if(payload.action==='acknowledge'){const a=datasets.exhibitionPosAttempts.find(x=>x.id===payload.attemptId);if(a?.status!=='committed')throw Error('Original receipt not committed');return {data:{status:'committed',attemptId:a.id,invoiceNo:a.invoiceNo}};}
 }
 if(name==='saveCustomerMaster'&&payload.action==='posQuickSave'){
  if(role!=='telecaller'||payload.channel!=='exhibition'||payload.mobile!=='9000000002')throw Error('Unexpected POS quick save');
  const id='mobile_'+payload.mobile;if(!customers.some(c=>c.id===id))customers.push({id,name:payload.name,mobile:payload.mobile,status:'active',type:'retail',totalOrders:0});
  return{data:{saved:true,customerId:id,created:true}};
 }
 if(name==='saveCustomerMaster'&&payload.action==='prepareTelecallerPosCrm'){
  if(role!=='telecaller'||!payload.saleId||!['store','exhibition'].includes(payload.channel))throw Error('Unexpected CRM prepare');
  if(new URL(location.href).searchParams.get('prepareUnavailable'))throw Error('Synthetic prepare unavailable');
  return{data:{prepared:true}};
 }
 if(name==='getPreviousPurchasePrices')return{data:{prices:{},actualPrices:[],lookupStatus:'complete',message:''}};
 if(name==='manageWhatsAppInvoiceDelivery'&&payload.action==='permissionStatus')return{data:{available:true,state:'unrecorded',revision:0}};
 if(name==='manageWhatsAppInvoiceDelivery'&&payload.action==='recordInPersonInvoiceOnce'){if(new URL(location.href).searchParams.has('permissionFailure'))throw Object.assign(Error('Synthetic connection lost'),{code:'functions/unavailable'});return{data:{recorded:true,revision:1,replayed:false}};}
 throw Error('Unexpected callable '+name);
};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'pos-price-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/modules/pos/CashierShiftPanel.svelte'))return `<script>import {onMount} from 'svelte';let {eventId,onShiftAccessChange}=\$props();onMount(()=>{onShiftAccessChange(true,'drawer-'+eventId);});</script><p>Exact event drawer fixture</p>`;if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import PosHome from './modules/pos/PosHome.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(PosHome,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},app={options:{projectId:'demo-pos-price'}},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;if(id.endsWith('/services/offline/connectivityMonitor.ts'))return `export const createConnectivityMonitor=({onStateChange})=>({start(){onStateChange('online')},stop(){}});`;if(id.endsWith('/services/offline/offlineOrderQueue.ts'))return `export const getOfflineOrderQueue=async()=>[],enqueueOfflineOrder=async()=>{throw Error('Fixture denies queued orders')},getOfflineSaleDocumentId=()=>'',updateOfflineOrder=enqueueOfflineOrder;`;}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});

try {
 for(const [width,channel] of [[390,'Exhibition'],[1280,'Store']]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});
  p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/');
  await p.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:channel==='Exhibition'?/Exhibition/:/Store/}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).waitFor();
  if(channel==='Exhibition')await p.getByText('Fixture exhibition',{exact:true}).first().waitFor();
  await p.getByPlaceholder('Search name or mobile…').fill('First Fixture');
  await p.getByRole('button',{name:/First Fixture 9000000001/}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  await cart.getByRole('button',{name:'UPI',exact:true}).click();
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  const review=width<768?cart:p.locator('.checkout-sheet');
  await review.locator('.payment-confirm-check input').check();
  await review.getByRole('button',{name:/Confirm & complete sale/}).click();
  try{await p.waitForFunction(()=>window.__retryFixture.datasets.sales.length>0,{},{timeout:15000});}catch(e){throw Error('Synthetic checkout did not commit: '+(await p.locator('body').innerText()).slice(-3000)+' '+await p.evaluate(()=>window.__retryFixture.error));}
  await p.getByText(/Invoice .* saved/).waitFor({timeout:15000});
  await p.locator('.pos-sale-confirmation').waitFor({state:'hidden',timeout:10000});
  await p.getByText('Choose sales channel to see products and stock.').waitFor();
  assert.equal(await p.locator('.channel-switch [aria-pressed=true]').count(),0);
  const state=await p.evaluate(()=>window.__retryFixture);
  const {attempts,commits,datasets}=state;
  assert.equal(attempts.length,2);assert.notEqual(attempts[0].find(w=>w.ref.table==='sales').data.invoiceNo,attempts[1].find(w=>w.ref.table==='sales').data.invoiceNo);
  for(const attempt of attempts){const sale=attempt.find(w=>w.ref.table==='sales').data;assert.equal(sale.items.length,1,'each callback must construct its own invoice lines');assert.equal(sale.items[0].lineTotal,750);assert.equal(sale.total,750);assert.equal(sale.paidAmount,750);assert.equal(sale.gstSnapshot.grossValue,750);assert.equal(sale.gstSnapshot.taxableValue,714.29);assert.equal(sale.gstSnapshot.totalTax,35.71);assert.equal(sale.gstSnapshot.cgst,17.86);assert.equal(sale.gstSnapshot.sgst,17.85);}
  assert.equal(datasets.sales.length,1);const sale=datasets.sales[0];assert.equal(sale.items.length,1);assert.equal(sale.invoiceSequenceNumber,2);assert.equal(sale.paymentMode,'UPI');
  assert.equal(datasets.inventoryMovements.length,1);assert.equal(datasets.inventoryMovements[0].quantity,1);assert.equal(datasets.inventoryMovements[0].sourceId,sale.id);assert.equal(datasets.inventoryMovements[0].referenceNo,sale.invoiceNo);
  assert.equal(datasets.customers[0].totalOrders,4);assert.equal(datasets.customers[0].lastInvoiceNo,sale.invoiceNo);
  for(const table of ['inventoryBatches','posStockBatches']){assert.equal(datasets[table].find(b=>b.warehouseId===channel.toLowerCase()).remainingQty,9);assert.ok(datasets[table].filter(b=>b.warehouseId!==channel.toLowerCase()).every(b=>b.remainingQty===10));}
  for(const table of ['sales','inventoryMovements','customers','inventoryBatches','posStockBatches'])assert.equal(commits.filter(w=>w.ref.table===table).length,1,table+' must only commit once');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await p.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Store/}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();if(width<768)await p.locator('.mobile-checkout-button').click();
  assert.equal(await cart.locator('.cart-payment-options button.active').count(),0);
  assert.equal(await p.evaluate(()=>window.__retryFixture.datasets.sales.length),1);
  console.log('PASS '+channel+' '+width+'px forced transaction retry: one committed invoice line, exact GST/tender, one movement and customer update; fresh choices reset');
  await p.close();
 }
 for(const [width,newCustomer,channel,method] of [[320,false,'Exhibition','UPI'],[390,true,'Exhibition','UPI'],[1280,false,'Exhibition','Cash'],[768,false,'Store','UPI']]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});
  p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/?role=telecaller');
  await p.locator('.channel-switch button').filter({hasText:channel}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).waitFor();
  if(newCustomer){
   await p.getByRole('button',{name:'＋ Add details'}).click();await p.getByLabel('Customer name',{exact:true}).fill('New synthetic');await p.getByLabel('Customer mobile',{exact:true}).fill('9000000002');
   await p.getByRole('button',{name:'＋ Save customer'}).click();await p.locator('.selected-customer').getByText('New synthetic',{exact:true}).waitFor();
  }else{
   await p.getByPlaceholder('Search name or mobile…').fill('First Fixture');await p.getByRole('button',{name:/First Fixture 9000000001/}).click();
  }
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  await cart.getByRole('button',{name:method,exact:true}).click();
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  const review=width<768?cart:p.locator('.checkout-sheet');
  await review.locator('.payment-confirm-check input').check();
  await review.locator('.invoice-consent-option input').check();
  await review.getByRole('button',{name:/Confirm & complete sale/}).click();
  try{await p.waitForFunction(()=>window.__retryFixture.datasets.sales.length===1&&window.__retryFixture.calls.some(x=>x.payload.action==='recordInPersonInvoiceOnce'),{},{timeout:15000});}catch{throw Error((await p.locator('body').innerText()).slice(-3000)+' '+await p.evaluate(()=>window.__retryFixture.error));}
  const {attempts,commits,datasets,calls}=await p.evaluate(()=>window.__retryFixture),sale=datasets.sales[0];
  assert.equal(attempts.length,2);assert.equal(sale.crmFollowUpMaterialization,undefined);assert.equal(sale.paymentMode,method);assert.equal(sale.channel,channel.toLowerCase());assert.equal(sale.total,750);
  assert.equal(calls.filter(x=>x.payload.action==='prepareTelecallerPosCrm').length,0);
  assert.equal(calls.filter(x=>x.payload.action==='recordInPersonInvoiceOnce').length,1);
  assert.equal(calls.find(x=>x.payload.action==='recordInPersonInvoiceOnce').payload.input.saleId,sale.id);
  await p.getByText(/Invoice .* saved/).waitFor({timeout:15000});await p.getByText(/WhatsApp invoice permission needs confirmation/).waitFor({state:'hidden',timeout:10000});
  assert.equal(await p.getByText(/WhatsApp permission for this invoice only recorded|WhatsApp invoice permission recorded/).count(),0);
  assert.equal(commits.filter(w=>w.ref.table==='leads').length,0);assert.equal(datasets.leads[0].assignedToUid,'another-user');
  assert.equal(datasets.inventoryMovements.length,1);assert.equal(commits.filter(w=>w.ref.table==='customers').length,1);
  assert.equal(datasets.customers.find(c=>c.id===sale.customerId).totalOrders,newCustomer?1:4);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log('PASS telecaller '+channel+' '+method+' '+(newCustomer?'new customer quick save':'repeat selected customer')+' consent and retry '+width);
  await p.close();
 }
 // A compact stock chip explains the unchanged override and a real shortage
 // stays visible on both payment review surfaces. A failed consent remains
 // visibly recoverable without re-billing the already committed invoice.
 for(const width of [320,1280]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/?zeroExpoStock=1&permissionFailure=1');
  await p.locator('.channel-switch button').filter({hasText:'Exhibition'}).click();
  const chip=p.locator('.pos-stock-override');await chip.waitFor();
  assert.equal(await chip.locator('p').isVisible(),false);await chip.locator('summary').click();
  assert.ok(await chip.getByText(/remainder is recorded as pending fulfilment/).isVisible());await chip.locator('summary').click();
  await p.getByPlaceholder('Search name or mobile…').fill('First Fixture');await p.getByRole('button',{name:/First Fixture 9000000001/}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  await cart.getByRole('button',{name:'UPI',exact:true}).click();
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  const review=width<768?cart:p.locator('.checkout-sheet'),confirm=review.getByRole('button',{name:/Confirm & complete sale/});
  assert.ok(await review.getByText('Stock shortage: excess quantity will remain pending fulfilment.',{exact:true}).isVisible());
  assert.equal(await confirm.isEnabled(),false);assert.equal(await p.evaluate(()=>window.__retryFixture.commits.length),0);
  await review.locator('.payment-confirm-check input').check();await review.locator('.invoice-consent-option input').check();await confirm.click();
  await p.getByRole('button',{name:'Retry permission only'}).waitFor({timeout:15000});
  await p.getByText(/permission is not confirmed. Retry permission only, not the bill/).waitFor({timeout:15000});
  await p.locator('.pos-sale-confirmation').waitFor({state:'hidden',timeout:10000});
  assert.ok(await p.getByRole('button',{name:'Retry permission only'}).isVisible());
  const state=await p.evaluate(()=>window.__retryFixture);assert.equal(state.datasets.sales.length,1);assert.equal(state.datasets.inventoryMovements.length,0);
  assert.equal(state.datasets.sales[0].stockFulfilmentStatus,'shortage_pending');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await p.close();console.log(width+'px compact status chip, shortage warning, payment guard and retained WhatsApp permission retry');
 }
 // Online billing must not silently require the optional locality field.
 // The same real POS entry point is exercised with isolated Firestore retries,
 // COD outstanding vs confirmed prepaid, and missing mandatory delivery fields.
 for(const [width,method] of [[1280,'COD'],[390,'UPI']]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/');
  await p.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Online/}).click();
  await p.getByPlaceholder('Search name or mobile…').fill('First Fixture');
  await p.getByRole('button',{name:/First Fixture 9000000001/}).click();
  await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();
  const address=p.getByLabel(/Full delivery address/),city=p.getByLabel(/City \/ town/),state=p.getByLabel(/^State/),pin=p.getByLabel(/PIN code/),locality=p.getByLabel(/Area \/ locality \(optional\)/);
  await address.fill('Fixture house 12, Fixture Street');await city.fill('Mangaluru');await state.fill('Karnataka');await pin.fill('575001');
  assert.equal(await locality.inputValue(),'');
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel'),review=width<768?cart:p.locator('.checkout-sheet');
  if(method==='COD')await cart.getByLabel('Other payment methods').selectOption('COD');else await cart.getByRole('button',{name:'UPI',exact:true}).click();
  const confirm=review.getByRole('button',{name:/Confirm & complete sale/});
  if(width>=768){
   // Missing required fields still fail visibly and BEFORE any transaction.
   for(const [control,value,message] of [[address,'Fixture house 12, Fixture Street','Complete the online delivery address, city and state.'],[city,'Mangaluru','Complete the online delivery address, city and state.'],[state,'Karnataka','Complete the online delivery address, city and state.'],[pin,'575001','Enter a valid 6-digit delivery PIN code.']]){
    await control.fill('');await p.getByRole('button',{name:'Review bill & payment'}).click();
    await confirm.click();const validation=review.getByRole('alert').filter({hasText:message});await validation.waitFor();assert.equal(await validation.innerText(),message);
    assert.equal(await p.evaluate(()=>window.__retryFixture.commits.length),0,'Missing delivery detail must not write any invoice or stock records');
    await review.getByRole('button',{name:'Back to bill',exact:true}).click();await control.fill(value);
   }
   await p.getByRole('button',{name:'Review bill & payment'}).click();
  }
  if(method==='COD'){
   assert.equal(await review.locator('.payment-confirm-check input').count(),0);
   await review.getByText('Collect on delivery',{exact:true}).waitFor();
  }else{
   assert.equal(await confirm.isEnabled(),false,'Prepaid still requires payment confirmation');
   await review.locator('.payment-confirm-check input').check();
  }
  await confirm.click();
  try{await p.waitForFunction(()=>window.__retryFixture.datasets.sales.length===1,{},{timeout:15000});}catch{throw Error('Online checkout did not commit: '+(await p.locator('body').innerText()).slice(-3000)+' '+await p.evaluate(()=>window.__retryFixture.error));}
  await p.getByText(/Invoice .* saved/).waitFor({timeout:15000});
  const {attempts,commits,datasets}=await p.evaluate(()=>window.__retryFixture),sale=datasets.sales[0];
  assert.equal(attempts.length,2);assert.equal(sale.channel,'online');assert.equal(sale.paymentMode,method);assert.equal(sale.total,750);assert.equal(sale.shippingPostOffice,'');
  assert.equal(sale.shippingAddress,'Fixture house 12, Fixture Street');assert.equal(sale.shippingCity,'Mangaluru');assert.equal(sale.shippingState,'Karnataka');assert.equal(sale.shippingPincode,'575001');
  assert.equal(sale.paidAmount,method==='COD'?0:750);assert.equal(sale.balanceDue,method==='COD'?750:0);assert.equal(sale.paymentStatus,method==='COD'?'unpaid':'paid');
  assert.equal(datasets.inventoryMovements.length,1);assert.equal(datasets.inventoryMovements[0].quantity,1);assert.equal(datasets.customers[0].totalOrders,4);
  for(const table of ['inventoryBatches','posStockBatches']){assert.equal(datasets[table].find(b=>b.warehouseId==='online').remainingQty,9);assert.ok(datasets[table].filter(b=>b.warehouseId!=='online').every(b=>b.remainingQty===10));}
  for(const table of ['sales','inventoryMovements','customers','inventoryBatches','posStockBatches'])assert.equal(commits.filter(w=>w.ref.table===table).length,1);
  console.log('PASS Online '+method+' '+width+'px optional locality, exact payment balance, one committed invoice and stock deduction; required details still blocked');
  await p.close();
 }
 // A retired lead-preparation callable is no longer a blocking dependency.
 const blocked=await browser.newPage({viewport:{width:390,height:950},serviceWorkers:'block'});blocked.setDefaultTimeout(60000);
 await blocked.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await blocked.goto('http://127.0.0.1:'+port+'/?role=telecaller&prepareUnavailable=1');
 await blocked.locator('.channel-switch button').filter({hasText:'Exhibition'}).click();
 await blocked.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).waitFor();
 await blocked.getByPlaceholder('Search name or mobile…').fill('First Fixture');await blocked.getByRole('button',{name:/First Fixture 9000000001/}).click();
 await blocked.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();await blocked.locator('.mobile-checkout-button').click();
 const blockedCart=blocked.locator('.mobile-cart-drawer');await blockedCart.getByRole('button',{name:'UPI',exact:true}).click();await blockedCart.locator('.payment-confirm-check input').check();await blockedCart.getByRole('button',{name:/Confirm & complete sale/}).click();
 await blocked.waitForFunction(()=>window.__retryFixture.datasets.sales.length===1,{},{timeout:15000});
 const saved=await blocked.evaluate(()=>window.__retryFixture);
 assert.equal(saved.calls.filter(x=>x.payload.action==='prepareTelecallerPosCrm').length,0);assert.equal(saved.datasets.sales.length,1);assert.equal(saved.datasets.inventoryMovements.length,1);assert.equal(saved.commits.filter(w=>w.ref.table==='leads').length,0);
 console.log('PASS telecaller can complete the invoice without retired CRM preparation');
 await blocked.close();
 for(const [width,role,eventId] of [[390,'cashier','fixture-event'],[1280,'owner','fixture-event-b']]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});p.setDefaultTimeout(60000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/?scoped=1&sharedDrawer=1&role='+role);
  if(role==='owner'){const selector=p.getByLabel('Choose exhibition');await selector.selectOption(eventId);}
  await p.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Exhibition/}).click();
  await p.getByText('Exhibition drawer · Open',{exact:true}).waitFor();await p.getByRole('button',{name:'Add Synthetic retry bottle to current bill'}).click();
  if(width<768)await p.locator('.mobile-checkout-button').click();const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');await cart.getByRole('button',{name:'Cash',exact:true}).click();
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();const review=width<768?cart:p.locator('.checkout-sheet');await review.locator('.payment-confirm-check input').check();await review.getByRole('button',{name:/Confirm & complete sale/}).click();
  await p.waitForFunction(()=>window.__retryFixture.datasets.sales.length===1&&window.__lostExpoResponse===true);await p.getByRole('button',{name:'Recover original bill'}).click();await p.getByText(/Original exhibition invoice .* already recorded/).waitFor();
  const {datasets,calls}=await p.evaluate(()=>window.__retryFixture);assert.equal(datasets.sales.length,1);assert.equal(datasets.sales[0].exhibitionId,eventId);assert.equal(datasets.sales[0].cashierShiftId,'drawer-'+eventId);assert.equal(datasets.sales[0].paymentMode,'Cash');assert.equal(datasets.inventoryMovements.length,1);assert.equal(datasets.inventoryMovements[0].exhibitionId,eventId);assert.equal(datasets.inventoryBatches.find(x=>x.id==='batch-exhibition-shared').remainingQty,30);assert.equal(datasets.inventoryBatches.find(x=>x.id==='batch-exhibition').remainingQty,eventId==='fixture-event'?9:10);assert.equal(datasets.inventoryBatches.find(x=>x.id==='batch-exhibition-b').remainingQty,eventId==='fixture-event-b'?6:7);assert.equal(calls.filter(x=>x.name==='manageExhibitionPosAttempt'&&x.payload.action==='prepare').length,1);await p.close();console.log('PASS scoped '+role+' '+width+'px: exact event, stock, existing POS, committed-response-loss receipt with one payment and sale');
 }
}finally{await browser.close();await vite.close();}
