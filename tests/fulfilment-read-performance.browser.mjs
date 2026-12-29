// Synthetic read-call benchmark and scope regression; no production Firebase connection.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
assert.ok(process.env.BASELINE_FILE,'Set BASELINE_FILE to the exact pre-optimization Fulfilment source from PR #622.');
const baseline=readFileSync(process.env.BASELINE_FILE,'utf8');
assert.ok(baseline.includes('const histories: Record<string, DispatchEvent[]> = {}'),'Benchmark baseline must be the pre-optimization Fulfilment source.');
const fixture=`
const sales=Array.from({length:38},(_,i)=>({id:'sale-'+(i+1),invoiceNo:'ONL-'+String(i+1).padStart(2,'0'),channel:'online',status:'completed',sourceLeadAssignedToUid:i<26?'tc-a':'tc-b',saleDate:'2026-12-28',paymentMode:'UPI',customerName:'Synthetic '+(i+1),customerMobile:'9000000000',shippingAddress:'Fixture address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',total:100}));
const allSales=[...sales,{...sales[0],id:'sale-store',channel:'store'},{...sales[0],id:'sale-pending',status:'pending'}];
const dispatch=sales.map(s=>({id:s.id,saleId:s.id,invoiceNo:s.invoiceNo,recipientName:s.customerName,recipientMobile:s.customerMobile,addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',courier:'India Post',trackingNumber:'123456789'+s.id.slice(5).padStart(4,'0'),status:'packed',codAmount:0}));
const datasets={sales:allSales,dispatchOrders:dispatch};
const role=uid=>uid.startsWith('tc-')?'telecaller':'owner';
export const doc=(_db,...p)=>p.join('/');export const collection=doc;export const query=(ref,...filters)=>({ref,filters});export const where=(field,op,value)=>({field,op,value});export const limit=n=>({limit:n});export const serverTimestamp=()=>({seconds:1});export class Timestamp{};
const snap=v=>({id:v?.id,data:()=>v??{},exists:()=>!!v});
export const getDoc=async ref=>{window.__docReads.push(ref);if(ref.startsWith('users/'))return snap({role:role(ref.split('/')[1]),status:'active'});return snap((datasets[ref.split('/')[0]]??[]).find(d=>d.id===ref.split('/')[1]));};
export const getDocFromServer=getDoc;
export const getDocs=async q=>{
 const name=typeof q==='string'?q:q.ref,filters=q.filters??[];
 window.__queryReads.push({name,filters});
 if(name.includes('/statusHistory')||name.includes('/communicationLog')){
   const id=name.split('/')[1],communication=name.endsWith('/communicationLog');
   window.__historyReads.push({name,filters});
   if(window.__holdHistory)await new Promise(resolve=>window.__releaseHistory.push(resolve));
   if(window.__failHistory===id&&!communication){window.__failHistory='';throw Error('Synthetic history unavailable');}
   let rows=communication?['tc-a','tc-b'].map(uid=>({id:'comm-'+uid+'-'+id,actorUid:uid,message:'Own update '+uid+' '+id,actorName:'Synthetic',createdAt:{seconds:2},status:'packed'})):[{id:'status-'+id,message:'Status '+id,actorName:'Synthetic',createdAt:{seconds:1},status:'packed'}];
   for(const f of filters)if(f.field)rows=rows.filter(r=>r[f.field]===f.value);
   return {docs:rows.map(snap)};
 }
 let list=datasets[name]??[];
 for(const f of filters)if(f.field)list=list.filter(r=>r[f.field]===f.value);
 if(name==='sales'&&window.__holdSales){window.__holdSales=false;await new Promise(resolve=>window.__releaseSales.push(resolve));}
 return {docs:list.map(snap)};
};
export const getDocsFromServer=getDocs;
export const runTransaction=async()=>{window.__writes++;throw Error('Synthetic fixture blocks writes');};
export const httpsCallable=()=>async()=>{window.__writes++;throw Error('Synthetic fixture blocks writes');};
`;
async function run(mode){
 const port=mode==='baseline'?5204:5205;
 const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/firestore','firebase/functions']},server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
  name:'fulfilment-read-fixture',enforce:'pre',
  resolveId(id){if(id==='firebase/firestore'||id==='firebase/functions')return '\0fixture-data';},
  load(id){if(id==='\0fixture-data')return fixture;},
  transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Fulfilment from './modules/fulfilment/Fulfilment.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Fulfilment,{target:document.getElementById('app')});`;
   if(id.endsWith('/modules/fulfilment/Fulfilment.svelte')&&mode==='baseline')return baseline;
   if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:window.__uid}},db={},functions={},hasConfig=true;`;
   if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){window.__switch=uid=>{auth.currentUser=uid?{uid}:null;cb(auth.currentUser);};queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
  }
 },svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 const historyCount=page=>page.evaluate(()=>window.__historyReads.length);
 async function pageFor(width,uid,holdHistory=false,holdSales=false){
  const p=await browser.newPage({viewport:{width,height:844}});await p.addInitScript(({uid,holdHistory,holdSales})=>{window.__uid=uid;window.__holdHistory=holdHistory;window.__holdSales=holdSales;window.__releaseHistory=[];window.__releaseSales=[];window.__docReads=[];window.__queryReads=[];window.__historyReads=[];window.__writes=0;},{uid,holdHistory,holdSales});
  p.on('pageerror',e=>console.error('Synthetic page error:',e.message));await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/');return p;
 }
 const search=p=>p.getByLabel('Search orders',{exact:true});const pager=p=>p.getByRole('navigation',{name:'Pagination for dispatch orders'}).first();
 const waitCount=(p,n)=>p.waitForFunction(n=>window.__historyReads.length===n,n);
 try{
  if(mode==='baseline'){
   const o=await pageFor(390,'owner-a');await search(o).waitFor();await o.locator('.dispatch-mobile-card').first().waitFor();assert.equal(await historyCount(o),76);console.log('Baseline actual 38 owner orders: 76 history queries before list rendered.');await o.close();
   const t=await pageFor(390,'tc-a');await t.getByText('Own update tc-a sale-1',{exact:true}).waitFor();assert.equal(await historyCount(t),52);console.log('Baseline actual 26 assigned telecaller orders: 52 history queries before list rendered.');await t.close();return;
  }
  for(const width of [320,390,768,1280]){
   const o=await pageFor(width,'owner-a');await search(o).waitFor();await o.locator('.dispatch-mobile-card').first().waitFor({state:'attached'});assert.equal(await historyCount(o),0);
   await search(o).fill('ONL-38');const manage=o.getByRole('button',{name:width<=950?'Manage shipment':'Manage',exact:true});await manage.click();assert.ok(await o.getByRole('dialog',{name:'Dispatch order details'}).isVisible());assert.equal(await historyCount(o),0);await o.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await o.evaluate(()=>window.__writes),0);await o.close();
   const p=await pageFor(width,'tc-a',true);await p.locator('.dispatch-mobile-card').first().waitFor({state:'attached'});await waitCount(p,24);assert.ok(await p.getByRole('button',{name:'All orders 26',exact:true}).isVisible());assert.ok(await p.getByText('Loading recent updates…',{exact:true}).first().isVisible());assert.equal(await p.getByRole('button',{name:'Bulk print labels',exact:true}).count(),0);
   assert.ok(await p.evaluate(()=>window.__queryReads.find(x=>x.name==='sales').filters.some(f=>f.field==='sourceLeadAssignedToUid'&&f.value==='tc-a')&&window.__historyReads.filter(x=>x.name.endsWith('/communicationLog')).every(x=>x.filters.some(f=>f.field==='actorUid'&&f.value==='tc-a'))&&!window.__queryReads.some(x=>x.name==='dispatchOrders')));
   await p.evaluate(()=>{window.__holdHistory=false;window.__releaseHistory.splice(0).forEach(resolve=>resolve());});await p.getByText('Own update tc-a sale-1',{exact:true}).waitFor();assert.equal(await p.getByText('Own update tc-b sale-1',{exact:true}).count(),0);
   await p.evaluate(()=>window.__failHistory='sale-13');await pager(p).getByRole('button',{name:'Next page'}).click();await waitCount(p,48);await p.getByText('History unavailable. Retry.',{exact:false}).waitFor();await p.getByRole('button',{name:'Retry history',exact:true}).click();await waitCount(p,50);await p.getByText('Own update tc-a sale-13',{exact:true}).waitFor();
   await pager(p).getByRole('button',{name:'Previous page'}).click();await p.getByText('Own update tc-a sale-1',{exact:true}).waitFor();assert.equal(await historyCount(p),50);
   await p.getByRole('button',{name:'Refresh orders',exact:true}).click();await waitCount(p,74);await p.getByText('Own update tc-a sale-1',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__writes),0);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
   console.log(width+'px: owner 0 history queries; telecaller first page 24, next page +24, retry +2, revisit +0, refresh +24; original actor scope and no writes.');await p.close();
  }
  const race=await pageFor(390,'tc-a',true);await waitCount(race,24);await race.evaluate(()=>window.__switch('owner-b'));await race.getByRole('button',{name:'All orders 38',exact:true}).waitFor();await race.evaluate(()=>{window.__holdHistory=false;window.__releaseHistory.splice(0).forEach(resolve=>resolve());});assert.equal(await race.getByText(/Own update tc-a/).count(),0);assert.equal(await race.getByText('Recent customer updates on this page',{exact:true}).count(),0);
  await race.evaluate(()=>window.__switch('tc-b'));await race.getByRole('button',{name:'All orders 12',exact:true}).waitFor();await waitCount(race,48);await race.getByText('Own update tc-b sale-27',{exact:true}).waitFor();assert.equal(await race.getByText(/Own update tc-a/).count(),0);assert.equal(await race.evaluate(()=>window.__writes),0);await race.close();
  const slow=await pageFor(390,'tc-a',false,true);await slow.waitForFunction(()=>window.__releaseSales.length===1);await slow.evaluate(()=>window.__switch('tc-b'));await slow.getByRole('button',{name:'All orders 12',exact:true}).waitFor();await slow.evaluate(()=>window.__releaseSales.splice(0).forEach(resolve=>resolve()));await slow.getByText('Own update tc-b sale-27',{exact:true}).waitFor();assert.equal(await slow.getByRole('button',{name:'All orders 26',exact:true}).count(),0);assert.equal(await slow.evaluate(()=>window.__docReads.some(x=>x==='dispatchOrders/sale-1')),false);assert.equal(await slow.evaluate(()=>window.__writes),0);await slow.close();
  console.log('Delayed history and list response account-switch regressions passed.');
 }finally{await browser.close();await vite.close();}
}
await run('baseline');await run('candidate');
