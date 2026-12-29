import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
const mock=`
const row=(id,v)=>({id,data:()=>v,exists:()=>true});
const batch={productId:'p',productName:'Synthetic bottle',sku:'B1',batchNo:'ABC',mfgDate:'2025-01-01',expiryDate:'2099-12-31',receivedDate:'2026-01-01',remainingQty:2.5,quantityReceived:5,unitCost:80,status:'active',warehouseId:'',warehouseType:''};
export const doc=(...a)=>({kind:a[1],id:a[2]});
export const collection=(db,kind)=>({kind});
export const query=ref=>ref;
export const where=(...a)=>a;
export const getDoc=async ref=>row(ref.id,{status:'active',role:window.__fixtureRole??new URLSearchParams(location.search).get('role')??'owner'});
export const getDocs=async ref=>({docs:ref.kind==='products'?[row('p',{name:'Synthetic bottle',sku:'B1',unit:'pcs',purchaseCost:80,status:'active',reorderLevel:10})]:['inventoryBatches','posStockBatches'].includes(ref.kind)?Array.from({length:Number(new URLSearchParams(location.search).get('count')||2)},(_,i)=>row('b'+String(i).padStart(2,'0'),{...batch,batchNo:'B'+i,warehouseId:JSON.parse(localStorage.getItem('assigned-fixture')||'[]').includes('b'+String(i).padStart(2,'0'))?'exhibition':'',warehouseType:JSON.parse(localStorage.getItem('assigned-fixture')||'[]').includes('b'+String(i).padStart(2,'0'))?'exhibition':''})):[]});
const denied=()=>{throw Error('Unexpected direct mutation in legacy assignment fixture');};
export const addDoc=denied,runTransaction=denied,serverTimestamp=denied,writeBatch=denied,updateDoc=denied;
`;
const apiMock=`export function httpsCallable(_f,name){return async p=>{if(name!=='manageInventoryTransactions')throw Error('Unexpected callable '+name);
 const calls=JSON.parse(localStorage.getItem('assignment-fixture-calls')||'[]');calls.push(p);localStorage.setItem('assignment-fixture-calls',JSON.stringify(calls));
 const rows=p.batchIds.map((id,i)=>({batchId:id,productName:'Synthetic bottle',sku:'B1',batchNo:'B'+Number(id.slice(1)),remainingQty:2.5,unitCost:i===0?80:null,status:'active'}));
 if(p.action==='legacy_exhibition_assignment_preview')return {data:{status:'preview',reviewDigest:'a'.repeat(64),destination:'exhibition',warehouseName:'Exhibition Warehouse',movementDate:p.movementDate,rows}};
 if(p.action==='legacy_exhibition_assignment'){
  if(window.__stale){window.__stale=false;throw Object.assign(Error('Selected records changed'),{details:{notApplied:true}});}
  localStorage.setItem('assigned-fixture',JSON.stringify(p.batchIds));
  if(!localStorage.getItem('assignment-lost')){localStorage.setItem('assignment-lost','yes');throw Error('Synthetic response lost');}
  return {data:{status:'completed',requestId:p.requestId,reviewDigest:p.reviewDigest,replayed:true,results:rows.map(r=>({batchId:r.batchId,movementId:'local-'+r.batchId,remainingQty:r.remainingQty}))}};
 }throw Error('Unknown action');}}`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5194,strictPort:true},plugins:[{name:'inventory-workspace-fixture',enforce:'pre',resolveId(id){if(id==='virtual:inventory-firestore')return '\0inventory-firestore';if(id==='virtual:inventory-functions')return '\0inventory-functions';},load(id){if(id==='\0inventory-firestore')return mock;if(id==='\0inventory-functions')return apiMock;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Inventory from './modules/inventory/Inventory.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.createElement('main');target.className='page-content';document.getElementById('app').append(target);mount(Inventory,{target});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:new URLSearchParams(location.search).get('uid')||'fixture'}},db={},functions={};window.__fixtureAuth=auth;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,callback){window.__fixtureAuthCallback=callback;callback();}`;
 if(id.endsWith('/modules/inventory/Inventory.svelte'))return source.replace("'firebase/firestore'","'virtual:inventory-firestore'").replace("'firebase/functions'","'virtual:inventory-functions'");if(id.endsWith('/modules/inventory/BulkWarehouseTransfer.svelte')||id.endsWith('/modules/inventory/OpeningStock.svelte')||id.endsWith('/modules/inventory/LegacyExhibitionAssignment.svelte'))return source.replace("'firebase/functions'","'virtual:inventory-functions'");
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const url='http://127.0.0.1:5194/';
async function open(context,params=''){const p=await context.newPage();p.setDefaultTimeout(45000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(url+params);await p.getByRole('button',{name:'Stock',exact:true}).waitFor();return p;}
async function audit(p){await p.getByRole('button',{name:'More',exact:false}).click();await p.getByRole('button',{name:'Audit',exact:true}).click();return p.getByRole('region',{name:'Legacy Exhibition stock assignment'});}
const calls=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('assignment-fixture-calls')||'[]'));
try{
 for(const [width,role] of [[320,'owner'],[390,'super_admin'],[768,'manager'],[1280,'inventory_manager']]){
  const ctx=await browser.newContext({viewport:{width,height:844}});let p=await open(ctx,'?role='+role);let pane=await audit(p);
  await pane.getByText('2 selected · 5 units').waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const first=pane.getByRole('checkbox').first();await first.uncheck();await pane.getByText('1 selected · 2.5 units').waitFor();await first.check();
  await pane.getByRole('button',{name:'Review selected batches'}).click();await pane.getByText('Review exact batches').waitFor();assert.ok(await pane.getByText('Not recorded',{exact:true}).isVisible());assert.equal((await calls(p)).length,1);
  await p.evaluate(()=>window.__stale=true);await pane.getByRole('button',{name:'Confirm assignment'}).click();await pane.getByText(/No assignment applied/).waitFor();assert.equal(await p.evaluate(()=>localStorage.getItem('wellwith:legacy-exhibition-assignment:fixture')),null);
  await pane.getByRole('button',{name:'Review selected batches'}).click();await pane.getByText('Review exact batches').waitFor();await pane.getByRole('button',{name:'Confirm assignment'}).click();await pane.getByText(/outcome unconfirmed/).waitFor();
  const marker=await p.evaluate(()=>JSON.parse(localStorage.getItem('wellwith:legacy-exhibition-assignment:fixture')));assert.equal(marker.uid,'fixture');
  await p.close();p=await open(ctx,'?role='+role);await p.getByRole('button',{name:'Review legacy assignment'}).click();pane=p.getByRole('region',{name:'Legacy Exhibition stock assignment'});await pane.getByRole('button',{name:'Retry exact assignment'}).click();await p.getByText(/Assigned 2 batches/).first().waitFor();const all=await calls(p);assert.equal(all.length,5);assert.deepEqual(all[3],all[4]);assert.deepEqual(all[4],marker.payload);assert.equal(await p.evaluate(()=>localStorage.getItem('wellwith:legacy-exhibition-assignment:fixture')),null);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));console.log(width+'px '+role+' selection, stale, lost/reopened exact retry, no direct mutation');await ctx.close();
 }
 const cap=await browser.newContext({viewport:{width:390,height:844}});let p=await open(cap,'?count=61');let pane=await audit(p);await pane.getByText(/More than 60 candidates/).waitFor();assert.equal(await pane.getByRole('button',{name:'Review selected batches'}).isEnabled(),false);assert.equal(await pane.getByRole('button',{name:'Select all'}).isEnabled(),false);
 for(let i=0;i<60;i++)await pane.getByRole('checkbox').nth(i).check();assert.equal(await pane.getByRole('checkbox').last().isEnabled(),false);await pane.getByRole('button',{name:'Review selected batches'}).click();await pane.getByText('Review exact batches').waitFor();assert.equal((await calls(p))[0].batchIds.length,60);assert.equal((await calls(p)).length,1);
 // Switch account before delayed lock acquisition: no commit and no new-account marker.
 await p.evaluate(()=>Object.defineProperty(navigator,'locks',{configurable:true,value:{request:(_k,cb)=>new Promise(resolve=>window.__releaseAssignment=()=>{window.__fixtureAuth.currentUser={uid:'other'};window.__fixtureAuthCallback();resolve(cb());})}}));await pane.getByRole('button',{name:'Confirm assignment'}).click();await p.waitForFunction(()=>typeof window.__releaseAssignment==='function');await p.evaluate(()=>window.__releaseAssignment());await p.waitForTimeout(150);assert.equal((await calls(p)).length,1);assert.equal(await p.evaluate(()=>localStorage.getItem('wellwith:legacy-exhibition-assignment:other')),null);await cap.close();
 for(const role of ['accounts','cashier','telecaller','hr','marketing','dispatch']){
  const ctx=await browser.newContext({viewport:{width:390,height:844}});const p=await open(ctx,'?role='+role);const more=p.getByRole('button',{name:'More',exact:false});if(await more.count()){await more.click();const a=p.getByRole('button',{name:'Audit',exact:true});if(await a.count())await a.click();}
  assert.equal(await p.getByRole('region',{name:'Legacy Exhibition stock assignment'}).count(),0);assert.equal((await calls(p)).length,0);await ctx.close();
 }
 console.log('PASS: role isolation, >60 explicit selection and delayed account switch; no direct writes.');
}finally{await browser.close();await vite.close();}
