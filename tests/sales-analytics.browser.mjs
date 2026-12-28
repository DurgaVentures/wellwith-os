import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5228;
const fixtures=`
const tax={calculation:'inclusive',taxableValue:100,totalTax:18,cgst:9,sgst:9,igst:0,grossValue:118};
const item={productId:'p',productName:'Fixture product',sku:'P-01',quantity:1,saleUnit:'pack',lineTotal:118,unitPrice:118,costSnapshot:{unitCost:50,lineCost:50,source:'product_master_at_sale'},gstSnapshot:tax};
const rows=[];let i=0;
const add=(channel,patch={})=>{const id='r'+String(i++).padStart(5,'0');rows.push({id,invoiceNo:id,saleDate:'2026-11-15',createdAt:'2026-12-27',status:'completed',channel,paymentMode:'Cash',customerName:'Synthetic',total:118,paidAmount:118,balanceDue:0,gstSnapshot:tax,items:[item],...patch});};
for(const [channel,count] of [['store',540],['exhibition',40],['online',25],['b2b',15]])for(let n=0;n<count;n++)add(channel,channel==='online'&&n===0?{customerName:'  =1+1'}:{});
add('store',{invoiceNo:'CREDIT-RETURN',creditNoteAmount:18,lastCreditNoteId:'credit',paidAmount:100,balanceDue:0,lastReceiptId:'receipt'});
add('store',{invoiceNo:'SPLIT-VALID',paymentMode:'Split',paidAmount:80,balanceDue:38,paymentBreakdown:[{method:'Cash',amount:40},{method:'UPI',amount:40}]});
add('store',{invoiceNo:'SPLIT-BAD',paymentMode:'Split',paidAmount:50,balanceDue:68,paymentBreakdown:[{method:'Cash',amount:40},{method:'UPI',amount:40}]});
add('store',{invoiceNo:'MISSING',paidAmount:undefined,balanceDue:undefined,gstSnapshot:null,items:[{...item,costSnapshot:{unitCost:0,lineCost:0,source:'product_master_at_sale'}}]});
add('store',{invoiceNo:'BAD-GROSS',total:'118'});
add('store',{status:'cancelled',total:99999});
add('online',{saleDate:'2026-12-27',total:200,paidAmount:200,gstSnapshot:null});
const calls=window.__analyticsCalls=[];
const role=new URLSearchParams(location.search).get('role')||'owner';
export const collection=(_db,table)=>({table,filters:[]});export const doc=(_db,table,id)=>({table,id});
export const where=(field,op,value)=>({type:'where',field,op,value});export const orderBy=(field,direction)=>({type:'orderBy',field,direction});export const limit=(n)=>({type:'limit',n});export const startAfter=(cursor)=>({type:'cursor',cursor});
export const query=(r,...filters)=>({...r,filters:[...(r.filters||[]),...filters]});
const docSnap=v=>({id:v.id,data:()=>v});
export const onAuthStateChanged=(auth,fn)=>{queueMicrotask(()=>fn(auth.currentUser));window.__authChanged=fn;return()=>{};};
export const getDocFromServer=async(r)=>{calls.push({table:r.table,id:r.id});if(r.table!=='users')throw Error('Unexpected profile read');return {exists:()=>true,data:()=>({status:'active',role}),metadata:{fromCache:false,hasPendingWrites:false}};};
export const getDocsFromServer=async(r)=>{
 calls.push({table:r.table,filters:r.filters?.map(f=>f.type==='cursor'?{type:'cursor',id:f.cursor.id}:f)});
 if(r.table==='products')return {docs:[docSnap({id:'p',purchaseCost:50,piecesPerPack:10})],metadata:{fromCache:false}};
 if(r.table!=='sales')throw Error('Unexpected read: '+r.table);
 const fs=r.filters,sort=fs.find(f=>f.type==='orderBy'),limit=fs.find(f=>f.type==='limit'),cursor=fs.find(f=>f.type==='cursor');
 if(sort?.field!=='saleDate'||sort?.direction!=='asc'||!limit||limit.n>250||fs.filter(f=>f.type==='where').some(f=>f.field!=='saleDate'))throw Error('Unsafe analytics query');
 if(cursor&&window.__denySecond)throw Object.assign(Error('Synthetic denied later page'),{code:'permission-denied'});
 if(cursor&&window.__failSecond)throw Error('Synthetic later page unavailable');
 const values=rows.filter(v=>fs.filter(f=>f.type==='where').every(f=>f.op==='>='?v[f.field]>=f.value:v[f.field]<=f.value)).sort((a,b)=>a.saleDate.localeCompare(b.saleDate)||a.id.localeCompare(b.id));
 const start=cursor?values.findIndex(v=>v.id===cursor.cursor.id)+1:0;
 if(!cursor&&window.__delayFirst){window.__delayFirst=false;await new Promise(resolve=>{window.__unblock=resolve;});}
 return {docs:values.slice(start,start+limit.n).map(docSnap),metadata:{fromCache:false}};
};
const deny=async()=>{window.__writes=(window.__writes??0)+1;throw Error('No writes permitted')};
export const setDoc=deny,updateDoc=deny,addDoc=deny,deleteDoc=deny,runTransaction=deny;
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'analytics-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/auth'].includes(id))return '\0analytics-fixture';},load(id){if(id==='\0analytics-fixture')return fixtures;},transform(_,id){if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import {createSubscriber} from 'svelte/reactivity';import {verifiedStaffSession} from './services/firebase/verifiedStaffSession';import {auth} from './services/firebase/client';import SalesAnalytics from './modules/sales/SalesAnalytics.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class=\\\"app-frame\\\"><main class=\\\"main-area\\\"><div class=\\\"page-content\\\" id=\\\"fixture\\\"></div></main></div>';let session=null,notify=()=>{};const subscribe=createSubscriber(update=>{notify=update;return()=>{};});const read=()=>{subscribe();return session?.uid===auth.currentUser?.uid?session:null;};window.__setVerified=(uid,role,status,metadata,online=true)=>{auth.currentUser=uid?{uid}:null;session=verifiedStaffSession(session,uid,role?{role,status}:null,metadata,online);notify();};const shared=new URLSearchParams(location.search).has('shared');if(shared)window.__setVerified('fixture',new URLSearchParams(location.search).get('role')||'owner','active',{fromCache:false,hasPendingWrites:false});mount(SalesAnalytics,{target:document.getElementById('fixture'),props:shared?{readStaffSession:read}:{}});";if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app={options:{projectId:'demo-analytics'}},hasConfig=true;";}},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
async function pageAt(width,role='owner',shared=false){
 const p=await browser.newPage({viewport:{width,height:940},serviceWorkers:'block'});p.setDefaultTimeout(60000);p.on('pageerror',e=>console.log('Fixture page error:',e.message));
 await p.addInitScript(()=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:['2026-12-27T08:00:00Z']));}static now(){return new RealDate('2026-12-27T08:00:00Z').getTime();}};URL.createObjectURL=b=>{window.__csv=b.text();return 'blob:fixture';};HTMLAnchorElement.prototype.click=function(){window.__file=this.download;};});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?role='+role+(shared?'&shared=1':''));return p;
}
const kpi=(p,key)=>p.locator('[data-kpi='+key+']');
const value=async(p,key)=>Number((await kpi(p,key).innerText()).replace(/[^\d.]/g,''));
const complete=p=>p.getByText('Dated range scan finished',{exact:false}).waitFor();
try{
 for(const width of (process.env.ANALYTICS_WIDTHS?process.env.ANALYTICS_WIDTHS.split(',').map(Number):[320,390,768,1280])){
  const p=await pageAt(width);await complete(p);
  assert.equal(await value(p,'count'),1);
  await p.getByLabel('Sales period').selectOption('all');await complete(p);assert.equal(await value(p,'count'),626);
  await p.getByLabel('Sales period').selectOption('lastMonth');await complete(p);
  assert.equal(await value(p,'count'),625);assert.equal(await value(p,'gross'),73632);assert.equal(await value(p,'paid'),73390);assert.equal(await value(p,'due'),106);assert.equal(await value(p,'credit'),18);
  const scope=p.getByRole('group',{name:'Sales channel'});
  for(const [channel,n] of [['Store',545],['Exhibition',40],['Online',25],['B2B',15],['All',625]]){await scope.getByRole('button',{name:channel,exact:true}).click();assert.equal(await value(p,'count'),n);}
  await p.getByRole('button',{name:'Trend',exact:true}).click();await p.getByText('2026-11-01',{exact:true}).waitFor();await p.getByRole('button',{name:'Monthly',exact:true}).click();await p.getByText('2026-11',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Payments',exact:true}).click();await p.getByText('Split details unverified',{exact:true}).waitFor();await p.getByText('Method unverified / later receipt',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Products',exact:true}).click();await p.getByText('Fixture product',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Bills',exact:true}).click();await p.getByLabel('Search bill-wise profit').fill('CREDIT-RETURN');await p.getByRole('button',{name:'View bill details for CREDIT-RETURN'}).click();await p.getByRole('dialog').waitFor();await p.getByRole('button',{name:'Close',exact:true}).click();
  await p.getByRole('button',{name:'Overview',exact:true}).click();await scope.getByRole('button',{name:'Online',exact:true}).click();await p.getByRole('button',{name:'Export filtered sales CSV'}).click();const csv=await p.evaluate(()=>window.__csv);assert.equal(csv.trim().split(/\r?\n/).length,26);assert.ok(csv.includes("'  =1+1"));assert.ok(csv.trim().split(/\r?\n/).slice(1).every(line=>line.includes('"online"')&&line.includes('"2026-11-15"')));
  assert.equal(await p.evaluate(()=>window.__writes??0),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Horizontal overflow at '+width);
  const calls=await p.evaluate(()=>window.__analyticsCalls);assert.ok(calls.filter(c=>c.table==='sales').some(c=>c.filters.some(f=>f.type==='cursor')));
  console.log('PASS responsive '+width+'px: 625 same-date paginated invoices, global channel/period tabs, trend, payments, products, filtered export, bill detail, zero writes');
  if(process.env.SCREENSHOT_DIR)await p.screenshot({path:process.env.SCREENSHOT_DIR+'/analytics-'+width+'.png',fullPage:true});
  await p.close();
 }
 const p=await pageAt(390);await complete(p);await p.evaluate(()=>window.__failSecond=true);await p.getByLabel('Sales period').selectOption('lastMonth');await p.getByText('Partial dated range',{exact:false}).waitFor();assert.equal(await p.getByRole('button',{name:'Export filtered sales CSV'}).isEnabled(),false);assert.equal(await value(p,'count'),250);await p.evaluate(()=>window.__failSecond=false);await p.getByRole('button',{name:'Refresh Sales Analytics'}).click();await complete(p);assert.equal(await value(p,'count'),625);
 // A delayed old query cannot overwrite a fresh period or leave old values visible.
 await p.evaluate(()=>window.__delayFirst=true);await p.getByLabel('Sales period').selectOption('thisMonth');await p.waitForFunction(()=>typeof window.__unblock==='function');assert.equal(await kpi(p,'gross').count(),0);await p.getByLabel('Sales period').selectOption('lastMonth');await complete(p);assert.equal(await value(p,'count'),625);await p.evaluate(()=>window.__unblock());await p.waitForTimeout(200);assert.equal(await value(p,'count'),625);
 await p.getByLabel('Sales period').selectOption('custom');await p.getByLabel('From date').fill('2026-11-15');await p.getByLabel('To date').fill('2026-11-15');assert.equal(await kpi(p,'gross').count(),0);await p.getByRole('button',{name:'Apply dates'}).click();await complete(p);assert.equal(await value(p,'count'),625);await p.close();
 const denied=await pageAt(390,'cashier');await denied.getByText('Your assigned role does not have access to Sales Analytics.').waitFor();assert.equal(await denied.evaluate(()=>window.__analyticsCalls.filter(c=>c.table==='sales').length),0);assert.equal(await denied.getByRole('button',{name:'Export filtered sales CSV'}).isEnabled(),false);await denied.close();
 const shared=await pageAt(390,'owner',true);await complete(shared);
 const profileReads=()=>shared.evaluate(()=>window.__analyticsCalls.filter(c=>c.table==='users').length);
 assert.equal(await profileReads(),0);
 await shared.getByLabel('Sales period').selectOption('lastMonth');await complete(shared);assert.equal(await value(shared,'count'),625);assert.equal(await profileReads(),0);
 await shared.evaluate(()=>window.__denySecond=true);await shared.getByRole('button',{name:'Refresh Sales Analytics'}).click();await shared.getByText('Synthetic denied later page').waitFor();assert.equal(await kpi(shared,'gross').count(),0);assert.equal(await shared.getByRole('button',{name:'Export filtered sales CSV'}).isEnabled(),false);
 await shared.evaluate(()=>window.__denySecond=false);
 const valid={fromCache:false,hasPendingWrites:false};
 await shared.evaluate(v=>window.__setVerified('fixture','owner','active',v),valid);
 await shared.getByRole('button',{name:'Refresh Sales Analytics'}).click();await complete(shared);
 await shared.evaluate(()=>window.__delayFirst=true);await shared.getByRole('button',{name:'Refresh Sales Analytics'}).click();await shared.waitForFunction(()=>typeof window.__unblock==='function');
 // Deactivation invalidates an in-flight query before it can return.
 await shared.evaluate(v=>window.__setVerified('fixture','owner','inactive',v),valid);await shared.getByText('Verified online Sales Analytics access is unavailable.',{exact:false}).waitFor();
 await shared.evaluate(()=>window.__unblock());assert.equal(await kpi(shared,'gross').count(),0);
 // Cached and pending profile snapshots never authorize a sales fetch.
 for(const m of [{fromCache:true,hasPendingWrites:false},{fromCache:false,hasPendingWrites:true}]){
  const before=await shared.evaluate(()=>window.__analyticsCalls.length);
  await shared.evaluate(m=>window.__setVerified('fixture','owner','active',m),m);assert.equal(await shared.evaluate(()=>window.__analyticsCalls.length),before);
 }
 // Switch to an unauthorized account, then another verified authorized account.
 await shared.evaluate(v=>window.__setVerified('other','cashier','active',v),valid);await shared.getByText('Your assigned role does not have access to Sales Analytics.').waitFor();assert.equal(await kpi(shared,'gross').count(),0);
 await shared.evaluate(v=>window.__setVerified('third','owner','active',v),valid);await complete(shared);assert.equal(await profileReads(),0);
 // Offline or listener error is represented by clearing the verified context.
 await shared.evaluate(v=>window.__setVerified('third','owner','active',v,false),valid);await shared.getByText('Verified online Sales Analytics access is unavailable.',{exact:false}).waitFor();assert.equal(await kpi(shared,'gross').count(),0);
 await shared.evaluate(v=>window.__setVerified('third','owner','active',v),valid);await complete(shared);
 await shared.evaluate(()=>window.__setVerified('third',null,null,null));await shared.getByText('Verified online Sales Analytics access is unavailable.',{exact:false}).waitFor();assert.equal(await kpi(shared,'gross').count(),0);
 assert.equal(await profileReads(),0);assert.equal(await shared.evaluate(()=>window.__writes??0),0);await shared.close();
 console.log('PASS shared verified session: zero duplicate profile reads, late permission denial clears totals, account changes, cache/pending/offline/listener errors and stale query blocked');
 console.log('PASS partial failure + retry, stale response ignored, custom filter clears old results and unauthorized cashier no sales query');
}finally{await browser.close();await vite.close();}
