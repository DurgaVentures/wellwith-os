import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
const mock=`
const row=(id,v)=>({id,data:()=>v,exists:()=>true});
const batch={productId:'p',productName:'Synthetic bottle',sku:'B1',batchNo:'ABC',mfgDate:'2025-01-01',expiryDate:'2099-12-31',receivedDate:'2026-01-01',remainingQty:222.74999935,quantityReceived:250,unitCost:80,status:'active',warehouseId:'store',warehouseType:'store'};
const expo=()=>new URLSearchParams(location.search).has('events');
const eventBatch=(eventId,remainingQty)=>({...batch,warehouseId:'exhibition',warehouseType:'exhibition',exhibitionId:eventId,remainingQty});
const eventRows=()=>[row('ea',eventBatch('event-a',10)),row('eb',eventBatch('event-b',30)),row('shared',eventBatch('',5))];
const eventOptions=[row('event-a',{eventName:'January Expo',venue:'Hall A',city:'City A',status:'active',stockScopeVersion:1}),row('event-b',{eventName:'January Expo',venue:'Hall B',city:'City B',status:'active',stockScopeVersion:1})];
let nextId=0;
export const doc=(...a)=>({kind:a[1],id:a[2]??(a.length===1?'synthetic-transfer-'+(++nextId):undefined)});
export const collection=(db,kind)=>({kind});
export const query=(ref)=>ref;
export const where=(...a)=>a;
export const getDoc=async ref=>row(ref.id,{status:'active',role:new URLSearchParams(location.search).get('role')||'owner'});
export const getDocs=async ref=>({docs:ref.kind==='products'?[row('p',{name:'Synthetic bottle',sku:'B1',unit:'pcs',purchaseCost:80,status:'active',reorderLevel:10})]:['inventoryBatches','posStockBatches'].includes(ref.kind)?[row('b',batch),row('b2',{...batch,productId:'p2',productName:'Synthetic second',batchNo:'DEF',remainingQty:8}),...(expo()?eventRows():[])]:ref.kind==='exhibitionEvents'?(expo()?eventOptions:[]):ref.kind==='inventoryCounts'?[row('c',{status:'submitted',lines:[]})]:[]});
const denied=()=>{throw Error('Unexpected mutation in inventory fixture');};
export const addDoc=denied,runTransaction=denied,serverTimestamp=denied,writeBatch=denied,updateDoc=denied;
`;
const apiMock=`export function httpsCallable(_f,name){return async p=>{if(name==='recordOpeningStock'&&p.action==='listShortages')return {data:{shortages:[]}};if(name!=='manageInventoryTransactions')throw Error('Unexpected inventory callable '+name);const calls=JSON.parse(localStorage.getItem('bulk-fixture-calls')||'[]');calls.push(p);localStorage.setItem('bulk-fixture-calls',JSON.stringify(calls));if(p.action==='warehouse_transfer')return {data:{status:'completed',transferId:p.transferId,quantity:p.quantity,destinationBatchId:'destination-'+p.sourceBatchId}};const rows=p.lines.map(l=>({sourceBatchId:l.sourceBatchId,productName:l.sourceBatchId==='b'?'Synthetic bottle':'Synthetic second',batchNo:'TEST',expiryDate:'2099-12-31',available:({b:222.74999935,b2:8,ea:10,eb:30,shared:5})[l.sourceBatchId],quantity:l.quantity,after:({b:222.74999935,b2:8,ea:10,eb:30,shared:5})[l.sourceBatchId]-l.quantity}));const quantity=rows.reduce((sum,r)=>sum+r.quantity,0);if(p.action==='warehouse_bulk_transfer_preview')return {data:{ready:true,reviewDigest:'a'.repeat(64),rows,quantity,source:p.source,destination:p.destination,movementDate:p.movementDate,...('sourceEventId' in p?{sourceEventId:p.sourceEventId,destinationEventId:p.destinationEventId}:{})}};if(p.action==='warehouse_bulk_transfer'){if(!localStorage.getItem('bulk-fixture-response-lost')){localStorage.setItem('bulk-fixture-response-lost','yes');throw Error('Synthetic lost response');}return {data:{completed:true,replayed:true,requestId:p.requestId,quantity,results:rows.map(r=>({sourceBatchId:r.sourceBatchId,quantity:r.quantity,destinationBatchId:'destination-'+r.sourceBatchId,transferId:'transfer-'+r.sourceBatchId}))}};}throw Error('Unexpected transfer action');}}`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5181,strictPort:true},plugins:[{name:'inventory-workspace-fixture',enforce:'pre',resolveId(id){if(id==='virtual:inventory-firestore')return '\0inventory-firestore';if(id==='virtual:inventory-functions')return '\0inventory-functions';},load(id){if(id==='\0inventory-firestore')return mock;if(id==='\0inventory-functions')return apiMock;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inventory from './modules/inventory/Inventory.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.createElement('main');target.className='page-content';document.getElementById('app').append(target);mount(Inventory,{target});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={};window.__fixtureAuth=auth;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,callback){callback();}`;
 if(id.endsWith('/modules/inventory/Inventory.svelte'))return source.replace("'firebase/firestore'","'virtual:inventory-firestore'").replace("'firebase/functions'","'virtual:inventory-functions'");if(id.endsWith('/modules/inventory/BulkWarehouseTransfer.svelte')||id.endsWith('/modules/inventory/OpeningStock.svelte'))return source.replace("'firebase/functions'","'virtual:inventory-functions'");
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const context=await browser.newContext({viewport:{width,height:844}});let p=await context.newPage();p.setDefaultTimeout(45000);p.setDefaultNavigationTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5181/');
  await p.getByRole('button',{name:'Opening stock',exact:true}).waitFor();
  await p.locator('.inventory-stock-card,.inventory-stock-table').first().waitFor({state:'attached'});
  assert.ok(await p.locator('.inventory-batches').isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'stock overflow '+width);
  await p.getByRole('button',{name:'More',exact:false}).click();
  for(const label of ['＋ Receive','− Issue','Reorder','Intelligence','Expiry & ageing','History','Stock count','Audit','Returns & approvals'])assert.ok(await p.getByRole('button',{name:label,exact:true}).isVisible(),label);
  await p.getByRole('button',{name:'Audit',exact:true}).click();
  assert.ok(await p.getByText('Legacy stock → Exhibition Warehouse',{exact:true}).isVisible());
  assert.equal(await p.locator('.inventory-batches').count(),0);
  await p.getByRole('button',{name:'Opening stock',exact:true}).click();
  await p.locator('.opening-panel').waitFor();
  assert.equal(await p.locator('.inventory-metrics,.inventory-batches').count(),0);
  const box=await p.locator('.inventory-heading').boundingBox(), opening=await p.locator('.opening-panel').boundingBox();
  assert.ok(box.height<180,'header too tall '+width+': '+box.height);
  assert.ok(opening.y-box.y-box.height<30,'header gap '+width);
  await p.getByRole('button',{name:'+ Add batch'}).click();
  await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
  await p.getByLabel('Actual quantity 1').fill('6.5');
  await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')).entries[0].quantity==='6.5');
  await p.getByRole('button',{name:'Stock',exact:true}).click();
  await p.getByRole('button',{name:'Opening stock',exact:true}).click();
  assert.equal(await p.getByLabel('Actual quantity 1').inputValue(),'6.5');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'opening overflow '+width);
  await p.getByRole('button',{name:'More',exact:false}).click();await p.getByRole('button',{name:'＋ Receive',exact:true}).click();await p.getByRole('combobox',{name:'Product *',exact:true}).selectOption('p');
  await p.getByRole('button',{name:'Warehouses',exact:true}).click();
  for(const [name,batchNo,available,id] of [['Synthetic second','DEF','8','b2'],['Synthetic bottle','ABC','222.74999935','b']]){
   await p.getByRole('row').filter({hasText:name}).getByRole('button',{name:'Transfer',exact:true}).click();const single=p.locator('.warehouse-transfer-form');
   assert.equal(await single.getByLabel('Product / batch').inputValue(),name+' · '+batchNo);assert.equal(await single.getByLabel('Available in source').inputValue(),available);
   await single.getByLabel('Quantity to transfer *').fill('1');await single.getByRole('button',{name:'Confirm stock transfer'}).click();await single.waitFor({state:'detached'});
   const last=await p.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')).at(-1));assert.equal(last.action,'warehouse_transfer');assert.equal(last.sourceBatchId,id);assert.equal(last.quantity,1);
  }
  await p.evaluate(()=>localStorage.removeItem('bulk-fixture-calls'));await p.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();
  const bulk=p.getByRole('region',{name:'Bulk warehouse transfer'});await bulk.waitFor();await bulk.getByLabel('Destination warehouse').selectOption('online');await bulk.getByLabel('Product / batch 1').selectOption('b');await bulk.getByLabel('Whole quantity',{exact:true}).fill('2');await bulk.getByRole('button',{name:'＋ Add another batch'}).click();await bulk.getByLabel('Product / batch 2').selectOption('b2');await bulk.getByLabel('Whole quantity',{exact:true}).last().fill('3');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'bulk transfer overflow '+width);
  await bulk.getByRole('button',{name:'Review all batches'}).click();await bulk.getByText('Confirmed availability · 5 units').waitFor();await bulk.getByRole('button',{name:'Confirm 2 batch transfer'}).click();await bulk.getByText(/outcome not confirmed/).waitFor();
  await p.close();p=await context.newPage();p.setDefaultTimeout(45000);p.setDefaultNavigationTimeout(60000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5181/');const reopened=p.getByRole('region',{name:'Bulk warehouse transfer'});await reopened.getByRole('button',{name:'Retry exact bulk transfer'}).waitFor();await reopened.getByRole('button',{name:'Retry exact bulk transfer'}).click();await p.getByText(/Transferred 5 whole units across 2 batches/).waitFor();const calls=await p.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')));assert.equal(calls.length,3);assert.deepEqual(calls[1],calls[2]);assert.deepEqual(calls[1].lines,[{sourceBatchId:'b',quantity:2},{sourceBatchId:'b2',quantity:3}]);assert.equal(await p.evaluate(()=>localStorage.getItem('wellwith:warehouse-bulk-transfer:fixture')),null);
  console.log(width+'px compact header '+box.height+'px, gap '+(opening.y-box.y-box.height)+'px, owner tools, draft retained');
  await p.goto('http://127.0.0.1:5181/?role=telecaller');
  await p.getByText('Stock availability · read-only',{exact:true}).waitFor();
  assert.equal(await p.getByRole('button',{name:'Opening stock',exact:true}).count(),0);
  assert.equal(await p.locator('.inventory-more-button').count(),0);
  assert.equal(await p.getByText('Unit cost',{exact:true}).count(),0);
  await p.getByRole('button',{name:'Warehouses',exact:true}).click();
  assert.equal(await p.locator('.inventory-batches').count(),0);
  assert.equal(await p.getByRole('button',{name:'＋ Bulk transfer',exact:true}).count(),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'viewer overflow '+width);
  await context.close();
 }
 // Multi-event transfer through the real warehouse screen: source must be
 // exact, same warehouse/different venue works, and a lost result is retried.
 const eventContext=await browser.newContext({viewport:{width:390,height:844}});let ep=await eventContext.newPage();ep.setDefaultTimeout(45000);await ep.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await ep.goto('http://127.0.0.1:5181/?events=1');
 await ep.getByRole('button',{name:'Warehouses',exact:true}).click();await ep.getByRole('button',{name:/Exhibition 45/}).click();await ep.getByLabel('Exhibition stock location').selectOption('event-a');
 const eventPanel=ep.getByRole('table',{name:'Selected warehouse batch balances'});await eventPanel.locator('tbody tr').first().waitFor();assert.equal(await eventPanel.locator('tbody tr').count(),1);assert.match(await eventPanel.locator('tbody').innerText(),/10 pcs/);assert.doesNotMatch(await eventPanel.locator('tbody').innerText(),/30 pcs|5 pcs/);
 // Preview all supported event directions without submitting any stock mutations.
 await ep.getByRole('button',{name:/Store 230/}).click();await ep.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();let preview=ep.getByRole('region',{name:'Bulk warehouse transfer'});await preview.getByLabel('Destination exhibition').locator('option[value=event-a]').waitFor({state:'attached'});await preview.getByLabel('Destination exhibition').selectOption('event-a');await preview.getByLabel('Product / batch 1').selectOption('b');await preview.getByLabel('Whole quantity',{exact:true}).fill('1');await preview.getByRole('button',{name:'Review all batches'}).click();await preview.getByText('Confirmed availability · 1 units').waitFor();let call=await ep.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')).at(-1));assert.deepEqual([call.source,call.sourceEventId,call.destination,call.destinationEventId],['store','','exhibition','event-a']);await preview.getByRole('button',{name:'Close',exact:true}).click();
 await ep.getByRole('button',{name:/Exhibition 45/}).click();await ep.getByLabel('Exhibition stock location').selectOption('event-a');await ep.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();preview=ep.getByRole('region',{name:'Bulk warehouse transfer'});await preview.getByLabel('Product / batch 1').selectOption('ea');await preview.getByLabel('Whole quantity',{exact:true}).fill('1');await preview.getByRole('button',{name:'Review all batches'}).click();await preview.getByText('Confirmed availability · 1 units').waitFor();call=await ep.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')).at(-1));assert.deepEqual([call.source,call.sourceEventId,call.destination,call.destinationEventId],['exhibition','event-a','store','']);await preview.getByRole('button',{name:'Close',exact:true}).click();
 await ep.getByLabel('Exhibition stock location').selectOption('');await ep.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();preview=ep.getByRole('region',{name:'Bulk warehouse transfer'});await preview.getByLabel('Destination warehouse').selectOption('exhibition');await preview.getByLabel('Destination exhibition').selectOption('event-b');assert.deepEqual(await preview.getByLabel('Product / batch 1').locator('option').evaluateAll(es=>es.map(e=>e.value)),['','shared']);await preview.getByLabel('Product / batch 1').selectOption('shared');await preview.getByLabel('Whole quantity',{exact:true}).fill('1');await preview.getByRole('button',{name:'Review all batches'}).click();await preview.getByText('Confirmed availability · 1 units').waitFor();call=await ep.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')).at(-1));assert.deepEqual([call.source,call.sourceEventId,call.destination,call.destinationEventId],['exhibition','','exhibition','event-b']);await preview.getByRole('button',{name:'Close',exact:true}).click();await ep.evaluate(()=>localStorage.removeItem('bulk-fixture-calls'));await ep.getByLabel('Exhibition stock location').selectOption('event-a');
 await ep.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();let scoped=ep.getByRole('region',{name:'Bulk warehouse transfer'});await scoped.getByLabel('Source exhibition').locator('option[value=event-a]').waitFor({state:'attached'});assert.equal(await scoped.getByLabel('Source exhibition').inputValue(),'event-a');
 await scoped.getByLabel('Destination warehouse').selectOption('exhibition');await scoped.getByLabel('Destination exhibition').selectOption('event-b');assert.deepEqual(await scoped.getByLabel('Product / batch 1').locator('option').evaluateAll(es=>es.map(e=>e.value)),['','ea']);await scoped.getByLabel('Product / batch 1').selectOption('ea');await scoped.getByLabel('Whole quantity',{exact:true}).fill('2');await scoped.getByRole('button',{name:'Review all batches'}).click();await scoped.getByText('Confirmed availability · 2 units').waitFor();await scoped.getByRole('button',{name:'Confirm 1 batch transfer'}).click();await scoped.getByText(/outcome not confirmed/).waitFor();
 await ep.close();ep=await eventContext.newPage();await ep.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await ep.goto('http://127.0.0.1:5181/?events=1');scoped=ep.getByRole('region',{name:'Bulk warehouse transfer'});await scoped.getByRole('button',{name:'Retry exact bulk transfer'}).click();await ep.getByText(/Transferred 2 whole units across 1 batches/).waitFor();
 const scopedCalls=await ep.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')));assert.equal(scopedCalls.length,3);assert.equal(scopedCalls[0].source,'exhibition');assert.equal(scopedCalls[0].destination,'exhibition');assert.equal(scopedCalls[0].sourceEventId,'event-a');assert.equal(scopedCalls[0].destinationEventId,'event-b');assert.deepEqual(scopedCalls[1],scopedCalls[2]);
 await eventContext.close();console.log('Event-specific source isolation, same-warehouse event transfer and exact lost-response recovery passed');
 const raceContext=await browser.newContext({viewport:{width:390,height:844}});const race=await raceContext.newPage();race.setDefaultTimeout(45000);await race.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await race.goto('http://127.0.0.1:5181/');await race.getByRole('button',{name:'Warehouses',exact:true}).click();await race.getByRole('button',{name:'＋ Bulk transfer',exact:true}).click();const raceBulk=race.getByRole('region',{name:'Bulk warehouse transfer'});await raceBulk.getByLabel('Product / batch 1').selectOption('b');await raceBulk.getByLabel('Whole quantity',{exact:true}).fill('2');await raceBulk.getByRole('button',{name:'Review all batches'}).click();await raceBulk.getByText('Confirmed availability · 2 units').waitFor();
 await race.evaluate(()=>Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_key,cb)=>new Promise(resolve=>{window.__releaseBulkLock=()=>{const result=cb();window.__fixtureAuth.currentUser={uid:'different-account'};resolve(result);};})}}));
 await raceBulk.getByRole('button',{name:'Confirm 1 batch transfer'}).click();await race.waitForFunction(()=>typeof window.__releaseBulkLock==='function');assert.equal(await raceBulk.getByRole('button',{name:'Confirm 1 batch transfer'}).isEnabled(),false);assert.equal(await raceBulk.getByRole('button',{name:'Close',exact:true}).isEnabled(),false);
 await race.evaluate(()=>window.__releaseBulkLock());await race.waitForFunction(()=>window.__fixtureAuth.currentUser.uid==='different-account');await race.waitForTimeout(100);
 const raceCalls=await race.evaluate(()=>JSON.parse(localStorage.getItem('bulk-fixture-calls')||'[]'));assert.equal(raceCalls.length,1);assert.equal(raceCalls[0].action,'warehouse_bulk_transfer_preview');
 const marker=await race.evaluate(()=>JSON.parse(localStorage.getItem('wellwith:warehouse-bulk-transfer:fixture')));assert.equal(marker.uid,'fixture');assert.equal(marker.payload.lines[0].sourceBatchId,'b');assert.equal(await race.evaluate(()=>localStorage.getItem('wellwith:warehouse-bulk-transfer:different-account')),null);
 await race.close();const same=await raceContext.newPage();same.setDefaultTimeout(45000);await same.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await same.goto('http://127.0.0.1:5181/');await same.getByRole('button',{name:'Retry exact bulk transfer'}).waitFor();assert.equal(await same.evaluate(()=>JSON.parse(localStorage.getItem('wellwith:warehouse-bulk-transfer:fixture')).payload.requestId),marker.payload.requestId);await raceContext.close();console.log('Delayed lock/account switch sends no commit; original-account exact marker survives tab reopen.');
}finally{await browser.close();await vite.close();}
