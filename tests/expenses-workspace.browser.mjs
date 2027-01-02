// Real AppShell Expenses navigation and both existing child modules. Synthetic data only.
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
export const getDocs=async ref=>{const name=typeof ref==='string'?ref:ref.name;let docs=name==='expenseCategories'?[row('category',{businessUnit:'general',category:'Synthetic category',subcategories:[]})]:[];for(const f of ref.filters??[])if(f.field)docs=docs.filter(row=>row.data()[f.field]===f.value);window.__reads.push(ref);return {docs,size:docs.length};};
export const onSnapshot=(ref,optionsOrCb,maybeCb)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;getDoc(ref).then(snapshot=>cb({...snapshot,metadata:{fromCache:false,hasPendingWrites:false}}));return()=>{}},getDocFromServer=getDoc,getDocsFromServer=getDocs;
export const serverTimestamp=()=>{throw Error('Unexpected write')},Timestamp={},deleteDoc=()=>{throw Error('Unexpected delete')},updateDoc=()=>{throw Error('Unexpected update')},writeBatch=()=>{throw Error('Unexpected batch')},runTransaction=()=>{throw Error('Unexpected transaction')};
`;
const functions=`export const httpsCallable=(_f,name)=>async payload=>{if(name==='readStaffFeatureAccess'){if(Object.keys(payload).length)throw Error('Unexpected feature access target');window.__featureReads=(window.__featureReads??0)+1;throw Error('Synthetic access policy unavailable');}window.__calls.push({name,payload});if(name==='manageStaffCounterExpenses'&&payload.action==='list')return {data:{own:[],pending:[],canPay:false,mayReview:true,payoutsEnabled:true,activeShiftId:null,more:false}};throw Error('Unexpected mutation');};`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5207,strictPort:true},plugins:[{name:'orders-shell-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore')return '\0order-data';if(id==='firebase/functions')return '\0order-functions';if(id==='firebase/auth')return '\0order-auth';if(id==='firebase/messaging')return '\0order-message';},load(id){if(id==='\0order-data')return data;if(id==='\0order-functions')return functions;if(id==='\0order-auth')return "export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};";if(id==='\0order-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{}';},transform(source,id){
if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});";
if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
if(id.endsWith('/services/firebase/componentAuth.ts'))return 'export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return()=>{};}';
if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false,readStaffOrderPush=async()=>false,enableStaffOrderPush=async()=>false;';
if(['/hr/StaffPunchReminder.svelte','/pos/CashierShiftPanel.svelte','/hr/CounterHandoverExceptions.svelte'].some(x=>id.endsWith(x)))return '<script>let props=$props();</script>';
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
for(const width of [320,390,768,1280])for(const role of ['super_admin','owner','manager','cashier','accounts','inventory_manager','dispatch','hr','marketing','telecaller']){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);
 await p.addInitScript(()=>{window.__reads=[];window.__calls=[];});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5207/?role='+role);
 await p.waitForFunction(()=>document.querySelector('.sidebar')?.textContent.includes('Home'));
 const allowed=['super_admin','owner','manager','accounts'].includes(role);
 assert.equal(await p.locator('.sidebar').getByRole('button',{name:'Expenses',exact:true,includeHidden:true}).count(),Number(allowed));
 assert.equal(await p.locator('.sidebar').getByRole('button',{name:'Expense Master',exact:true,includeHidden:true}).count(),0);
 if(width<=650){
   await p.locator('.mobile-bottom-nav').getByRole('button',{name:/More|Menu/}).click();
   const menu=p.getByRole('complementary',{name:'Mobile navigation'});
   await menu.getByRole('searchbox',{name:'Search modules'}).fill('expense master');
   assert.equal(await menu.getByRole('button',{name:'Expenses',exact:true}).count(),Number(allowed));
   await menu.getByRole('button',{name:'Close menu',exact:true}).click();
 }
 await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'expensesMaster'}})));
 if(allowed){
   const tabs=p.getByRole('navigation',{name:'Expenses workspace'}),category=tabs.getByRole('button',{name:'Categories',exact:true});
   await p.getByRole('heading',{name:'Expense Master',exact:true}).waitFor();
   assert.equal(await category.getAttribute('aria-current'),'page');
   await p.getByText('Synthetic category',{exact:true}).waitFor();
   assert.equal(await p.getByRole('button',{name:/Add category/}).count(),1);
   await tabs.getByRole('button',{name:'Expenses',exact:true}).click();
   await p.getByRole('heading',{name:'Expenses',exact:true}).waitFor();
   await p.getByRole('button',{name:'Counter cash',exact:true}).waitFor();
   assert.equal(await tabs.getByRole('button',{name:'Expenses',exact:true}).getAttribute('aria-current'),'page');
   assert.ok(await p.evaluate(()=>window.__calls.every(x=>x.name==='manageStaffCounterExpenses'&&x.payload.action==='list')));
 }else{
   await p.evaluate(()=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key:'expenses'}})));
   assert.equal(await p.getByRole('navigation',{name:'Expenses workspace'}).count(),0);
   assert.equal(await p.evaluate(()=>window.__calls.filter(x=>/expense/i.test(x.name)).length),0);
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' overflow '+width);
 console.log(role,width+'px passed');await p.close();
}
console.log('40 role/viewport cases: one Expenses navigation, original routes, restricted categories, no writes.');
}finally{await browser.close();await vite.close();}
