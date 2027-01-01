// Real AppShell navigation + both existing children, synthetic data only.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const data=`
const role=()=>new URLSearchParams(location.search).get('role')||'owner';
const row=(id,value)=>({id,data:()=>value,exists:()=>true});
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic customer',saleDate:'2026-12-28',customerMobile:'9000000000',customerAddress:'Synthetic address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',sourceLeadAssignedToUid:'fixture',total:100};
const sales=[row('app-sale',{...base,invoiceNo:'ONL-APP-FIXTURE'}),row('manual-sale',{...base,invoiceNo:'ONL-MANUAL-FIXTURE',sourceLeadAssignedToUid:'other'}),...['store','exhibition','b2b'].map(channel=>row(channel,{...base,channel,invoiceNo:'EXCLUDED-'+channel}))];
export const doc=(_db,...p)=>p.join('/'),collection=doc,query=(name,...filters)=>({name,filters});
export const where=(field,op,value)=>({field,op,value}),limit=n=>({limit:n}),orderBy=()=>({});
export const getDoc=async ref=>ref.startsWith('users/')?row('fixture',{role:role(),status:'active',name:'Fixture'}):sales.find(s=>ref==='sales/'+s.id)||{exists:()=>false,id:ref};
export const getDocs=async ref=>{const name=typeof ref==='string'?ref:ref.name;let docs=name==='sales'?sales:[];for(const f of ref.filters??[])if(f.field)docs=docs.filter(row=>row.data()[f.field]===f.value);window.__reads.push(ref);return {docs,size:docs.length};};
export const onSnapshot=(ref,optionsOrCb,maybeCb,maybeError)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;getDoc(ref).then(snapshot=>cb({...snapshot,metadata:{fromCache:false,hasPendingWrites:false}}));if(ref.startsWith('users/')){window.__profileMetadata=async fromCache=>{const snapshot=await getDoc(ref);cb({...snapshot,metadata:{fromCache,hasPendingWrites:false}});};window.__profileError=()=>maybeError({code:'permission-denied',message:'Synthetic listener denied'});}return()=>{}},getDocFromServer=getDoc,getDocsFromServer=getDocs;
export const serverTimestamp=()=>{throw Error('Unexpected write')},Timestamp={},runTransaction=()=>{throw Error('Unexpected transaction')};
`;
const functions=`export const httpsCallable=(_f,name)=>async payload=>{window.__calls.push({name,payload});if(name==='manageOnlineOrders'&&payload.action==='list')return {data:{orders:[{id:'app-order',customerName:'Synthetic app order',customerMobile:'9000000000',items:[],total:100,deliveryAddress:'Fixture',status:'delivered',paymentStatus:'captured',orderType:'paid_online_order',saleId:'app-sale',invoiceNo:'ONL-APP-FIXTURE',createdAt:'2026-12-28T01:00:00Z',staffNote:''}]}};throw Error('Unexpected call');};`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5206,strictPort:true},plugins:[{name:'orders-shell-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore')return '\0order-data';if(id==='firebase/functions')return '\0order-functions';if(id==='firebase/auth')return '\0order-auth';if(id==='firebase/messaging')return '\0order-message';},load(id){if(id==='\0order-data')return data;if(id==='\0order-functions')return functions;if(id==='\0order-auth')return "export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};";if(id==='\0order-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{}';},transform(source,id){
if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});";
if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
if(id.endsWith('/services/firebase/componentAuth.ts'))return 'export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return()=>{};}';
if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false,readStaffOrderPush=async()=>false,enableStaffOrderPush=async()=>false;';
if(['/hr/StaffPunchReminder.svelte','/pos/CashierShiftPanel.svelte','/hr/CounterHandoverExceptions.svelte'].some(x=>id.endsWith(x)))return '<script>let props=$props();</script>';
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
for(const width of [320,390,768,1280])for(const role of ['super_admin','owner','manager','dispatch','inventory_manager','telecaller','cashier','accounts','hr','marketing']){
const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);
await p.addInitScript(()=>{window.__reads=[];window.__calls=[];});
await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
await p.goto('http://127.0.0.1:5206/?role='+role+'&appOrders=1');
const both=['super_admin','owner','manager','dispatch'].includes(role),dispatchOnly=['inventory_manager','telecaller'].includes(role),allowed=both||dispatchOnly;
if(both)await p.getByRole('heading',{name:'App Orders',exact:true}).waitFor();
else await p.waitForFunction(()=>document.querySelector('.sidebar')?.textContent.includes('Home'));
const navLabel=both?'Online orders':role==='telecaller'?'Order tracking':'Dispatch & labels';
const nav=p.locator('.sidebar button[title="'+navLabel+'"]');
assert.equal(await nav.count(),Number(allowed),role+' navigation count');
assert.equal(await p.locator('.sidebar button[title="Fulfilment & Dispatch"]').count(),0);
if(width<=650){await p.getByRole('button',{name:both?'Toggle navigation':'Account and all modules',exact:true}).click();const menu=p.getByRole('complementary',{name:'Mobile navigation'});await menu.getByRole('searchbox',{name:'Search modules'}).fill('dispatch');assert.equal(await menu.getByRole('button',{name:navLabel,exact:true}).count(),Number(allowed));await menu.getByRole('button',{name:'Close menu',exact:true}).click();}
if(dispatchOnly)await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'fulfilment'}})));
if(both){const tabs=p.getByRole('navigation',{name:'App Orders workspace'});await tabs.getByRole('button',{name:'Dispatch & labels'}).click();}
if(allowed){
await p.getByRole('heading',{name:'Dispatch & labels',exact:true}).waitFor();
if(both&&width===390){await p.evaluate(async()=>{await window.__profileMetadata(true);await window.__profileMetadata(false);});assert.equal(await p.getByRole('heading',{name:'Dispatch & labels',exact:true}).count(),1,'metadata-only profile event must not replay appOrders deep link');}
await p.waitForFunction(()=>document.body.textContent.includes('ONL-APP-FIXTURE'));
assert.equal(await p.getByRole('button',{name:'Bulk print labels'}).count(),Number(role!=='telecaller'));
assert.equal(await p.locator('.fulfilment-module').getByText('ONL-MANUAL-FIXTURE',{exact:true}).count()>0,role!=='telecaller');
assert.equal(await p.locator('.fulfilment-module').getByText(/EXCLUDED-/).count(),0);
if(both){await p.getByRole('navigation',{name:'App Orders workspace'}).getByRole('button',{name:'Orders',exact:true}).click();await p.getByRole('heading',{name:'App Orders',exact:true}).waitFor();await p.getByRole('navigation',{name:'Order stages'}).getByRole('button',{name:'All orders 1',exact:true}).click();await p.getByRole('region',{name:'App order list'}).locator('.order').first().click();await p.getByRole('button',{name:'Scan sticker & generate A5 India Post label'}).click();await p.getByRole('heading',{name:'Dispatch & labels',exact:true}).waitFor();await p.getByText('Scan or enter the physical India Post sticker before generating the label.',{exact:true}).waitFor();}
else {assert.equal(await p.getByRole('navigation',{name:'App Orders workspace'}).count(),0);await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'appOrders'}})));assert.equal(await p.getByRole('heading',{name:'Dispatch & labels',exact:true}).count(),1);assert.equal(await p.evaluate(()=>window.__calls.length),0);}
}else{await p.evaluate(()=>{for(const key of ['appOrders','fulfilment'])window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}}));});assert.equal(await p.evaluate(()=>window.__calls.length),0);assert.equal(await p.getByRole('navigation',{name:'App Orders workspace'}).count(),0);}
assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' overflow '+width);
if(role==='owner'&&width===390){await p.evaluate(()=>window.__profileError());await p.getByText('Unable to verify your user profile (permission-denied): Synthetic listener denied',{exact:true}).waitFor();assert.equal(await p.getByRole('navigation',{name:'App Orders workspace'}).count(),0);}
console.log(role,width+'px passed');await p.close();}
console.log('40 role/viewport cases: single navigation, exact legacy capabilities, invoice-only dispatch, telecaller assigned-only, denied routes, existing scan handoff, no writes.');
}finally{await browser.close();await vite.close();}
