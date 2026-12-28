import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {readFile} from 'node:fs/promises';
const port=5196,base='http://127.0.0.1:'+port;
// A baseline source can be supplied locally from the exact parent commit; native CI
// always tests the candidate. Only synthetic fixtures, no real Firebase requests.
const baseline=process.env.INVENTORY_BASELINE_SOURCE?await readFile(process.env.INVENTORY_BASELINE_SOURCE,'utf8'):'';
const mock=`
const row=(id,v)=>({id,data:()=>v,exists:()=>true});
const products=[row('p',{name:'Fixture Bottle',sku:'B1',unit:'pcs',purchaseCost:80,status:'active',reorderLevel:2})];
const batch={productId:'p',productName:'Fixture Bottle',sku:'B1',batchNo:'STORE-1',expiryDate:'2099-12-31',receivedDate:'2026-12-01',remainingQty:6,quantityReceived:8,unitCost:80,status:'active',warehouseId:'store',warehouseType:'store'};
const batches=[row('b1',batch),row('b2',{...batch,batchNo:'EX-1',warehouseId:'exhibition',warehouseType:'exhibition',remainingQty:4})];
const movements=[1,2,3].map(i=>row('m'+i,{type:'sales_out',batchId:'b1',productId:'p',productName:'Fixture Bottle',sku:'B1',batchNo:'STORE-1',quantity:1,movementDate:'2026-12-26',referenceNo:'ONL-1',sourceType:'sale'}));
const orders=[row('r',{status:'returned',saleId:'s',invoiceNo:'ONL-1',recipientName:'Fixture recipient',rtoStatus:'received',rtoReceivedCondition:'sealed_intact',rtoStockDisposition:'restock_after_check'})];
export const doc=(...a)=>({kind:a[1],id:a[2]});export const collection=(_db,kind)=>({kind});export const query=ref=>ref;export const where=(...a)=>a;
export const getDoc=async ref=>{window.__reads.push('doc:'+ref.kind+':'+ref.id);if(ref.kind==='users')return row(ref.id,{status:'active',role:window.__role});if(ref.kind==='businessSettings')return row(ref.id,{});return row(ref.id,{receivedQty:ref.id==='m3'?1:0});};
export const getDocs=async ref=>{window.__reads.push('collection:'+ref.kind);if(ref.kind==='inventoryMovements'){if(window.__motion==='deny')throw Error('Synthetic denied movement read');if(window.__motion==='delay')await new Promise(r=>window.__releaseMovement=r);}return{docs:({products,inventoryBatches:batches,posStockBatches:batches,inventoryMovements:movements,dispatchOrders:orders,inventoryCounts:[row('count',{status:'submitted',countDate:'2026-12-26',lines:[]})],suppliers:[],sales:[],purchaseInvoices:[]})[ref.kind]||[]};};
const denied=()=>{throw Error('Unexpected mutation');};export const addDoc=denied,runTransaction=denied,serverTimestamp=denied,writeBatch=denied,updateDoc=denied;`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'inventory-read-fixture',enforce:'pre',resolveId(id){if(id==='virtual:read-firestore')return '\0read-firestore';if(id==='virtual:read-functions')return '\0read-functions';},load(id){if(id==='\0read-firestore')return mock;if(id==='\0read-functions')return `export const httpsCallable=()=>async()=>{throw Error('Unexpected callable');};`;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inventory from './modules/inventory/Inventory.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.createElement('main');target.className='page-content';document.getElementById('app').append(target);mount(Inventory,{target});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={};window.__fixtureAuth=auth;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,callback){window.__changeAccount=(role,uid)=>{window.__role=role;auth.currentUser={uid};callback();};callback();}`;
 if(id.endsWith('/modules/inventory/Inventory.svelte'))return (baseline||source).replace("'firebase/firestore'","'virtual:read-firestore'").replace("'firebase/functions'","'virtual:read-functions'");if(id.endsWith('/modules/inventory/BulkWarehouseTransfer.svelte')||id.endsWith('/modules/inventory/OpeningStock.svelte'))return source.replace("'firebase/functions'","'virtual:read-functions'");
}},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function page(width,role='owner',motion='normal'){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(45000);p.setDefaultNavigationTimeout(60000);await p.addInitScript(({role,motion})=>{window.__role=role;window.__motion=motion;window.__reads=[];},{role,motion});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(base);await p.locator('.inventory-stock-card,.inventory-stock-table').first().waitFor({state:'attached'});return p;}
const reads=p=>p.evaluate(()=>window.__reads.slice());
async function tool(p,label){if(!await p.getByRole('button',{name:label,exact:true}).isVisible())await p.locator('.inventory-more-button').click();await p.getByRole('button',{name:label,exact:true}).click();}
async function fit(p,label){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),label+' overflow');}
try{
 for(const width of [320,390,768,1280]){
  const p=await page(width);assert.ok(await p.locator('.inventory-metrics').getByText('10',{exact:true}).isVisible());
  let initial=await reads(p);
  if(baseline){
    await p.waitForFunction(()=>window.__reads.filter(r=>r.startsWith('doc:rtoStockReceiptProgress:')).length===3);
    initial=await reads(p);assert.equal(initial.length,12);console.log(width+'px baseline management '+initial.length+' read invocations');await p.close();continue;
  }
  assert.equal(initial.length,7);assert.deepEqual(initial.filter(r=>/inventoryMovements|dispatchOrders|rtoStockReceiptProgress/.test(r)),[]);assert.ok(initial.includes('collection:posStockBatches'));assert.ok(initial.includes('collection:suppliers'));assert.ok(initial.includes('collection:inventoryCounts'));await fit(p,'stock');
  await p.getByRole('button',{name:'Warehouses',exact:true}).click();await p.getByRole('button',{name:/Store 6/}).waitFor();await p.getByRole('button',{name:/Exhibition 4/}).waitFor();await fit(p,'warehouses');assert.equal((await reads(p)).length,7);
  await tool(p,'History');await p.locator('.movement-event').first().waitFor();assert.equal((await reads(p)).filter(r=>r==='collection:inventoryMovements').length,1);assert.equal((await reads(p)).length,8);await fit(p,'history');
  await tool(p,'Audit');await p.getByText('Movements inspected',{exact:true}).waitFor();assert.equal((await reads(p)).length,8);
  await tool(p,'Returns & approvals');await p.getByRole('button',{name:'Reconcile stock'}).waitFor();assert.equal((await reads(p)).length,12);await p.getByRole('button',{name:'Reconcile stock'}).click();await p.getByLabel('Original product / batch').waitFor();assert.equal(await p.getByLabel('Original product / batch').locator('option').count(),2);await fit(p,'returns');
  await p.getByRole('button',{name:'Stock',exact:true}).click();await p.locator('.inventory-batches').getByRole('button',{name:'Refresh'}).click();await p.locator('.inventory-stock-card,.inventory-stock-table').first().waitFor({state:'attached'});assert.equal((await reads(p)).filter(r=>r==='collection:inventoryMovements').length,1);await p.close();
  const viewer=await page(width,'telecaller');const vr=await reads(viewer);assert.equal(vr.length,4);assert.ok(vr.includes('collection:posStockBatches'));assert.deepEqual(vr.filter(r=>/inventoryBatches|inventoryMovements|dispatchOrders|suppliers|inventoryCounts|rtoStockReceiptProgress/.test(r)),[]);assert.equal(await viewer.locator('.inventory-more-button').count(),0);assert.equal(await viewer.getByText('Unit cost',{exact:true}).count(),0);await fit(viewer,'viewer');await viewer.close();
  console.log(width+'px candidate 7 vs baseline 12 initial management reads; viewer 4; deferred history, audit, RTO detail and refresh verified');
 }
 if(!baseline){
  const failed=await page(390,'owner','deny');await tool(failed,'Audit');await failed.getByRole('button',{name:'Retry audit evidence'}).waitFor();assert.equal(await failed.getByText('No detected exceptions',{exact:true}).count(),0);await failed.evaluate(()=>window.__motion='normal');await failed.getByRole('button',{name:'Retry audit evidence'}).click();await failed.getByText('Movements inspected',{exact:true}).waitFor();await failed.close();
  const stale=await page(390,'owner','delay');await tool(stale,'Returns & approvals');await stale.waitForFunction(()=>typeof window.__releaseMovement==='function');assert.equal(await stale.getByRole('button',{name:'Reconcile stock'}).count(),0);await stale.evaluate(()=>window.__changeAccount('telecaller','other'));await stale.getByText('Stock availability · read-only',{exact:true}).waitFor();await stale.locator('.inventory-stock-card,.inventory-stock-table').first().waitFor({state:'attached'});await stale.evaluate(()=>window.__releaseMovement());await stale.waitForTimeout(100);assert.equal((await reads(stale)).filter(r=>r==='collection:dispatchOrders').length,0);assert.equal(await stale.getByText('Stock value',{exact:true}).count(),0);assert.equal(await stale.locator('.inventory-more-button').count(),0);await stale.close();
  const intelligence=await page(390,'owner');await tool(intelligence,'Intelligence');await intelligence.getByText('Products with ≤14 days\' cover',{exact:true}).waitFor();const ir=await reads(intelligence);assert.ok(ir.includes('collection:inventoryMovements'));assert.ok(ir.includes('collection:sales'));assert.ok(ir.includes('collection:purchaseInvoices'));assert.ok(!ir.includes('collection:dispatchOrders'));await intelligence.close();
  console.log('Denied evidence retry, no false green audit, stale UID suppressed, and complete intelligence movement prerequisite passed');
 }
}finally{await browser.close();await vite.close();}
