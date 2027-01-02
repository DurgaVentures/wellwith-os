// Real AppShell navigation + both existing children, synthetic data only.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const data=`
const role=()=>new URLSearchParams(location.search).get('role')||'owner';
const row=(id,value)=>({id,data:()=>value,exists:()=>true});
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic customer',saleDate:'2026-12-28',customerMobile:'9000000000',customerAddress:'Synthetic address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',sourceLeadAssignedToUid:'fixture',total:100};
const sales=[row('app-sale',{...base,invoiceNo:'ONL-APP-FIXTURE'}),row('manual-sale',{...base,customerName:'Synthetic manual COD',invoiceNo:'ONL-MANUAL-FIXTURE',sourceLeadAssignedToUid:'other',paymentMode:'COD',paymentStatus:'unpaid',paidAmount:0,balanceDue:100}),row('history-sale',{...base,customerName:'Synthetic historical invoice',invoiceNo:'ONL-HISTORY-FIXTURE',sourceLeadAssignedToUid:'other'}),...['store','exhibition','b2b'].map(channel=>row(channel,{...base,channel,invoiceNo:'EXCLUDED-'+channel}))];
const dispatches=[row('history-sale',{invoiceNo:'ONL-HISTORY-FIXTURE',status:'delivered',trackingNumber:'HISTORICAL-TRACKING'})];
window.__makeFixturePacked=()=>dispatches.push(row('manual-sale',{saleId:'manual-sale',invoiceNo:'ONL-MANUAL-FIXTURE',status:'packed',recipientName:'Synthetic manual COD',recipientMobile:'9000000000',addressLine:'Synthetic address',city:'Mangaluru',state:'Karnataka',pincode:'575002',courier:'India Post',codAmount:100,trackingNumber:''}));
export const doc=(_db,...p)=>p.join('/'),collection=doc,query=(name,...filters)=>({name,filters});
export const where=(field,op,value)=>({field,op,value}),limit=n=>({limit:n}),orderBy=()=>({}),startAfter=()=>({}),documentId=()=>({});
export const getDoc=async ref=>ref==='staffFeaturePolicySignals/current'&&location.search.includes('features=1')?row('current',{revision:window.__featureRevision??0}):ref.startsWith('users/')?row('fixture',{role:role(),status:'active',name:'Fixture'}):sales.find(s=>ref==='sales/'+s.id)||dispatches.find(s=>ref==='dispatchOrders/'+s.id)||{exists:()=>false,id:ref};
export const getDocs=async ref=>{const name=typeof ref==='string'?ref:ref.name;let docs=name==='sales'?sales:name==='dispatchOrders'?dispatches:[];for(const f of ref.filters??[])if(f.field)docs=docs.filter(row=>f.op==='in'?f.value.includes(row.data()[f.field]):row.data()[f.field]===f.value);for(const f of ref.filters??[])if(f.limit)docs=docs.slice(0,f.limit);window.__reads.push(ref);return {docs,size:docs.length};};
export const onSnapshot=(ref,optionsOrCb,maybeCb,maybeError)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;getDoc(ref).then(snapshot=>cb({...snapshot,metadata:{fromCache:false,hasPendingWrites:false}}));if(ref==='staffFeaturePolicySignals/current'&&location.search.includes('features=1')){window.__setFeatureEnabled=async enabled=>{window.__featureEnabled=enabled;window.__featureRevision=(window.__featureRevision??0)+1;const snapshot=await getDoc(ref);cb({...snapshot,metadata:{fromCache:false,hasPendingWrites:false}});};}if(ref.startsWith('users/')){window.__profileMetadata=async fromCache=>{const snapshot=await getDoc(ref);cb({...snapshot,metadata:{fromCache,hasPendingWrites:false}});};window.__profileError=()=>maybeError({code:'permission-denied',message:'Synthetic listener denied'});}return()=>{}},getDocFromServer=getDoc,getDocsFromServer=getDocs;
export const serverTimestamp=()=>{throw Error('Unexpected write')},Timestamp={},runTransaction=()=>{throw Error('Unexpected transaction')};
`;
const functions=`export const httpsCallable=(_f,name)=>async payload=>{if(name==='readStaffFeatureAccess'){if(Object.keys(payload).length)throw Error('Unexpected feature access target');window.__featureReads=(window.__featureReads??0)+1;if(!location.search.includes('features=1'))throw Error('Synthetic access policy unavailable');const g=window.__featureEnabled!==false;return{data:{uid:'fixture',role:new URLSearchParams(location.search).get('role'),revision:window.__featureRevision??0,features:{'sales.general':g,'sales.general_totals':g,'staffAttendance.own_history':true,'lunchAdmin.historical_entry':false}}};}if(name==='readGeneralSalesRegister'){window.__generalCalls=(window.__generalCalls??0)+1;if(window.__featureEnabled===false)throw Error('Synthetic denied');if(payload.action==='summary'){const one={todayGross:10000,monthGross:10000,todayCount:1,monthCount:1,cash:10000,upi:0,card:0,other:0,unclassified:0,due:0,unknownPaidCount:0,invalidCount:0};return{data:{summaryByChannel:{all:one,store:one},complete:true,verifiedAt:new Date().toISOString(),examined:1}};}return{data:{page:payload.page,rows:[{invoiceNo:'SAFE-GENERAL-FIXTURE',date:'2026-12-28',channel:'store',status:'completed',paymentMode:'Cash',totalPaise:10000,units:1}],examined:1,nextPage:null,capped:false,scopeFrom:'',scopeTo:'',scopeLimited:false,verifiedAt:new Date().toISOString(),totals:{grossPaise:10000,count:1,unknown:0}}};}window.__calls.push({name,payload});if(name==='manageOnlineOrders'&&payload.action==='list')return {data:{orders:[{id:'app-order',customerName:'Synthetic app order',customerMobile:'9000000000',items:[],total:100,deliveryAddress:'Fixture',status:'delivered',paymentStatus:'captured',orderType:'paid_online_order',saleId:'app-sale',invoiceNo:'ONL-APP-FIXTURE',createdAt:'2026-12-28T01:00:00Z',staffNote:''},{id:'historical-app-order',customerName:'Synthetic historical app',customerMobile:'9000000000',items:[],total:100,deliveryAddress:'Fixture',status:'delivered',paymentStatus:'captured',orderType:'paid_online_order',invoiceNo:'ONL-HISTORY-FIXTURE',createdAt:'2026-12-27T01:00:00Z',staffNote:''}]}};throw Error('Unexpected call');};`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5206,strictPort:true},plugins:[{name:'orders-shell-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore')return '\0order-data';if(id==='firebase/functions')return '\0order-functions';if(id==='firebase/auth')return '\0order-auth';if(id==='firebase/messaging')return '\0order-message';},load(id){if(id==='\0order-data')return data;if(id==='\0order-functions')return functions;if(id==='\0order-auth')return "export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};";if(id==='\0order-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{}';},transform(source,id){
if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});";
if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
if(id.endsWith('/services/firebase/componentAuth.ts'))return 'export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return()=>{};}';
if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false,readStaffOrderPush=async()=>false,enableStaffOrderPush=async()=>false;';
if(['/hr/StaffPunchReminder.svelte','/pos/CashierShiftPanel.svelte','/hr/CounterHandoverExceptions.svelte'].some(x=>id.endsWith(x)))return '<script>let props=$props();</script>';
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
for(const width of [320,375,390,430,768,1280])for(const role of ['super_admin','owner','manager','dispatch','inventory_manager','telecaller','cashier','accounts','hr','marketing']){
const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);
await p.addInitScript(()=>{window.__reads=[];window.__calls=[];});
await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
await p.goto('http://127.0.0.1:5206/?role='+role+'&appOrders=1');
const both=['super_admin','owner','manager','dispatch'].includes(role),dispatchOnly=['inventory_manager','telecaller'].includes(role),allowed=both||dispatchOnly;
if(both)await p.getByRole('heading',{name:'Online Orders',exact:true}).waitFor();
else await p.waitForFunction(()=>document.querySelector('.sidebar')?.textContent.includes('Home'));
const navLabel=role==='telecaller'?'Order tracking':'Online orders';
const nav=p.locator('.sidebar button[title="'+navLabel+'"]');
assert.equal(await nav.count(),Number(allowed),role+' navigation count');
assert.equal(await p.locator('.sidebar button[title="Dispatch & labels"]').count(),0);
assert.equal(await p.locator('.sidebar button[title="Fulfilment & Dispatch"]').count(),0);
if(width<=650){await p.getByRole('button',{name:both?'Toggle navigation':'Account and all modules',exact:true}).click();const menu=p.getByRole('complementary',{name:'Mobile navigation'});await menu.getByRole('searchbox',{name:'Search modules'}).fill('dispatch');assert.equal(await menu.getByRole('button',{name:navLabel,exact:true}).count(),Number(allowed));await menu.getByRole('button',{name:'Close menu',exact:true}).click();}
if(allowed)await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'fulfilment'}})));
assert.equal(await p.getByRole('navigation',{name:'App Orders workspace'}).count(),0,'no redundant Orders/Dispatch tabs');
if(both){
  await p.getByRole('heading',{name:'Online Orders',exact:true}).waitFor();
  await p.getByRole('combobox',{name:'More order stages'}).selectOption('all');
  const list=p.getByRole('region',{name:'App order list'});const appRow=list.locator('.order').filter({hasText:'Synthetic app order'});const posRow=list.locator('.order').filter({hasText:'Synthetic manual COD'});assert.equal(await list.locator('.order').count(),4,'app-linked sale deduplicated only by explicit identity');assert.equal(await appRow.count(),1);assert.match(await appRow.textContent(),/App/i);assert.equal(await posRow.count(),1);assert.match(await posRow.textContent(),/POS/i);assert.equal(await list.locator('.order').filter({hasText:'Synthetic historical app'}).count(),1);assert.equal(await list.locator('.order').filter({hasText:'Synthetic historical invoice'}).count(),1,'invoice number/mobile match without explicit link cannot deduplicate');assert.equal(await list.getByText(/EXCLUDED-/).count(),0);
  await appRow.click();assert.equal(await p.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0,'no scan after delivery');
  await p.getByRole('button',{name:'Label · address · history',exact:true}).click();await p.getByRole('region',{name:'Order shipment tools'}).waitFor();await p.getByRole('heading',{name:'ONL-APP-FIXTURE',exact:true}).waitFor();
  assert.equal(await p.locator('.orders-workspace').count(),1,'original Online Orders remains mounted behind its own shipment panel');assert.equal(await p.locator('.orders-workspace h1').textContent(),'Online Orders');assert.equal(await p.locator('.fulfilment-module .dispatch-hub-heading').count(),0,'no standalone Dispatch workspace mounted');
  if(width===390){await p.evaluate(async()=>{await window.__profileMetadata(true);await window.__profileMetadata(false);});assert.equal(await p.getByRole('heading',{name:'ONL-APP-FIXTURE',exact:true}).count(),1,'metadata-only profile event must not reset shipment detail');}
  await p.locator('.fulfilment-module .drawer-head').getByRole('button',{name:'Close',exact:true}).click();
  if(width<=1000)await p.getByRole('region',{name:'Order details'}).getByRole('button',{name:'Back to orders'}).click();
  await p.getByRole('navigation',{name:'Order stages'}).getByRole('button',{name:/To pack 1/}).click();await list.locator('.order').filter({hasText:'Synthetic manual COD'}).click();
  const details=p.getByRole('region',{name:'Order details'});assert.match(await details.innerText(),/Collect on delivery/);assert.match(await details.innerText(),/Outstanding ₹100/);assert.doesNotMatch(await details.innerText(),/Payment captured/);assert.equal(await p.getByRole('button',{name:'Accept & Generate ONL Invoice',exact:true}).count(),0);assert.equal(await p.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0,'pending POS cannot scan');
  await p.getByRole('button',{name:'Prepare / pack order',exact:true}).click();await p.getByRole('heading',{name:'ONL-MANUAL-FIXTURE',exact:true}).waitFor();
  const sheet=p.getByRole('dialog',{name:'Dispatch order details'});assert.equal(await sheet.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0);
  assert.equal(await sheet.getByRole('region',{name:'Delivery address'}).getByLabel('Recipient name *',{exact:true}).count(),0);
  await sheet.getByRole('button',{name:'Close',exact:true}).click();
  if(width<=1000)await p.getByRole('region',{name:'Order details'}).getByRole('button',{name:'Back to orders'}).click();
  await p.evaluate(()=>window.__makeFixturePacked());await p.getByRole('button',{name:'Refresh app orders'}).click();
  await p.getByRole('navigation',{name:'Order stages'}).getByRole('button',{name:/Packed 1/}).click();await list.locator('.order').filter({hasText:'Synthetic manual COD'}).click();
  await p.getByRole('button',{name:'Label · address · history',exact:true}).click();await sheet.getByRole('heading',{name:'ONL-MANUAL-FIXTURE'}).waitFor();
  assert.ok(await sheet.getByRole('button',{name:'Scan & dispatch',exact:true}).isEnabled(),'embedded sheet exposes existing packed-only scan action');
  await sheet.getByRole('button',{name:'Scan & dispatch',exact:true}).click();
  const scan=p.getByRole('dialog',{name:'Scan & dispatch'});await scan.getByRole('heading',{name:'ONL-MANUAL-FIXTURE'}).waitFor();await scan.getByRole('button',{name:'Close',exact:true}).click();
assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name!=='manageOnlineOrders'||x.payload.action!=='list').length),0,'direct POS dispatch must never call app mutation');assert.ok(await p.evaluate(()=>window.__reads.some(x=>x.name==='sales'&&x.filters?.some(f=>f.field==='channel'&&f.value==='online')&&x.filters?.some(f=>f.limit===501))), 'bounded Online-only source query');
}else if(dispatchOnly){
 await p.getByRole('heading',{name:/Dispatch & labels|Online Orders|Order tracking/}).waitFor();await p.waitForFunction(()=>document.body.textContent.includes('ONL-APP-FIXTURE'));
 assert.equal(await p.getByRole('button',{name:'Bulk print labels'}).count(),Number(role!=='telecaller'));assert.equal(await p.locator('.fulfilment-module').getByText('ONL-MANUAL-FIXTURE',{exact:true}).count()>0,role!=='telecaller');assert.equal(await p.locator('.fulfilment-module').getByText(/EXCLUDED-/).count(),0);
 await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'appOrders'}})));assert.equal(await p.evaluate(()=>window.__calls.length),0);
}else{await p.evaluate(()=>{for(const key of ['appOrders','fulfilment'])window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}}));});assert.equal(await p.evaluate(()=>window.__calls.length),0);assert.equal(await p.getByRole('region',{name:'Order shipment tools'}).count(),0);}
assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' overflow '+width);
if(role==='owner'&&width===390){await p.evaluate(()=>window.__profileError());await p.getByText('Unable to verify your user profile (permission-denied): Synthetic listener denied',{exact:true}).waitFor();assert.equal(await p.getByRole('region',{name:'Order shipment tools'}).count(),0);}
console.log(role,width+'px passed');await p.close();}
console.log('60 role/viewport cases: one workspace, legacy route alias and exact capabilities, invoice-only shipment, restricted and denied routes, no stock/payment writes.');
// A newly eligible role enters the original Sales Register route, not raw
// operational invoices. The same live revision listener must remove active
// content on revocation before the next callable request.
const feature=await browser.newPage({viewport:{width:390,height:844}});feature.setDefaultTimeout(25000);feature.on('pageerror',e=>console.log('Synthetic safe-sales page error:',e.message));
await feature.addInitScript(()=>{window.__reads=[];window.__calls=[];});
await feature.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
await feature.goto('http://127.0.0.1:5206/?role=hr&features=1');
await feature.locator('.sidebar button[title="Sales register"]').waitFor({state:'attached'});
await feature.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'sales'}})));
const safe=feature.locator('.sr-panel');await safe.waitFor().catch(async e=>{console.log('Synthetic safe-sales route:',(await feature.locator('body').innerText()).slice(0,1800));throw e;});await safe.getByText('SAFE-GENERAL-FIXTURE',{exact:true}).filter({visible:true}).first().waitFor();
assert.equal(await feature.getByRole('button',{name:'Operational invoices'}).count(),0);assert.equal(await feature.getByRole('button',{name:'General sales',exact:true}).count(),0);assert.ok(await feature.getByRole('heading',{name:'Sales Register',exact:true}).isVisible());assert.ok(await feature.getByRole('region',{name:'Today and this month sales'}).isVisible());
assert.equal(await feature.evaluate(()=>window.__reads.filter(x=>(typeof x==='string'?x:x.name)==='sales').length),0,'safe access did not fetch raw sales');
await feature.evaluate(()=>window.__setFeatureEnabled(false));await feature.getByText('Module access restricted',{exact:true}).waitFor();assert.equal(await safe.count(),0);assert.equal(await feature.getByText('SAFE-GENERAL-FIXTURE',{exact:true}).count(),0);
const calls=await feature.evaluate(()=>window.__generalCalls);await feature.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'sales'}})));assert.equal(await feature.evaluate(()=>window.__generalCalls),calls);
await feature.evaluate(()=>window.__setFeatureEnabled(true));await safe.getByText('SAFE-GENERAL-FIXTURE',{exact:true}).filter({visible:true}).first().waitFor();assert.equal(await feature.evaluate(()=>window.__calls.length),0);await feature.close();
console.log('Safe Sales Register route: authorized HR sees projection only; realtime revocation clears view and blocks navigation; explicit re-enable restores.');

}finally{await browser.close();await vite.close();}
