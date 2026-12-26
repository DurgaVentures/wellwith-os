import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
const mock=`
const row=(id,v)=>({id,data:()=>v,exists:()=>true});
const batch={productId:'p',productName:'Synthetic bottle',sku:'B1',batchNo:'ABC',mfgDate:'2025-01-01',expiryDate:'2099-12-31',receivedDate:'2026-01-01',remainingQty:222.74999935,quantityReceived:250,unitCost:80,status:'active',warehouseId:'store',warehouseType:'store'};
export const doc=(...a)=>({kind:a[1],id:a[2]});
export const collection=(db,kind)=>({kind});
export const query=(ref)=>ref;
export const where=(...a)=>a;
export const getDoc=async ref=>row(ref.id,{status:'active',role:new URLSearchParams(location.search).get('role')||'owner'});
export const getDocs=async ref=>({docs:ref.kind==='products'?[row('p',{name:'Synthetic bottle',sku:'B1',unit:'pcs',purchaseCost:80,status:'active',reorderLevel:10})]:['inventoryBatches','posStockBatches'].includes(ref.kind)?[row('b',batch)]:ref.kind==='inventoryCounts'?[row('c',{status:'submitted',lines:[]})]:[]});
const denied=()=>{throw Error('Unexpected mutation in inventory fixture');};
export const addDoc=denied,runTransaction=denied,serverTimestamp=denied,writeBatch=denied,updateDoc=denied;
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5181,strictPort:true},plugins:[{name:'inventory-workspace-fixture',enforce:'pre',resolveId(id){if(id==='virtual:inventory-firestore')return '\0inventory-firestore';},load(id){if(id==='\0inventory-firestore')return mock;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inventory from './modules/inventory/Inventory.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.createElement('main');target.className='page-content';document.getElementById('app').append(target);mount(Inventory,{target});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions=null;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,callback){callback();}`;
 if(id.endsWith('/modules/inventory/Inventory.svelte'))return source.replace("'firebase/firestore'","'virtual:inventory-firestore'");
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);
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
  console.log(width+'px compact header '+box.height+'px, gap '+(opening.y-box.y-box.height)+'px, owner tools, draft retained');
  await p.goto('http://127.0.0.1:5181/?role=telecaller');
  await p.getByText('Stock availability · read-only',{exact:true}).waitFor();
  assert.equal(await p.getByRole('button',{name:'Opening stock',exact:true}).count(),0);
  assert.equal(await p.locator('.inventory-more-button').count(),0);
  assert.equal(await p.getByText('Unit cost',{exact:true}).count(),0);
  await p.getByRole('button',{name:'Warehouses',exact:true}).click();
  assert.equal(await p.locator('.inventory-batches').count(),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'viewer overflow '+width);
  await p.close();
 }
}finally{await browser.close();await vite.close();}
