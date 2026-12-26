import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5179,strictPort:true},plugins:[{name:'opening-stock-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Opening from './modules/inventory/OpeningStock.svelte';import './styles/global.css';mount(Opening,{target:document.getElementById('app'),props:{products:[{id:'p',name:'Synthetic bottle',sku:'B',purchaseCost:100}],batches:[{id:'old',productId:'p',warehouseId:'',warehouseType:'',remainingQty:0.66666667,unitCost:75,batchNo:'L1',expiryDate:'2099-12-31',status:'active',productName:'Synthetic bottle'}],reload:async()=>{}}});`;
 if(id.endsWith('/OpeningStock.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",`const httpsCallable=()=>async (data:any)=>{const w=window as any;(w.__openingCalls??=[]).push(data);return {data:data.action==='preview'?{recorded:false,ready:true,reviewDigest:'a'.repeat(64),policy:{b2bWarehouse:'disabled',quantityOfferWarehouse:'online'},warehouseTotals:{store:{quantity:6.5,valuePaise:52163},online:{quantity:0,valuePaise:0},exhibition:{quantity:0,valuePaise:0}},closedHistoricalBatches:1,after:6.5,valuePaise:52163}:{recorded:true,warehouse:'all',openingId:'fixture-opening',after:6.5,valuePaise:52163}};};`);
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:location.search.includes('other')?'other':'fixture'}},functions={};`;
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5179/');
 await p.getByRole('button',{name:'+ Add batch'}).click();
 await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
 await p.getByLabel('Actual quantity 1').fill('6.5');
 await p.getByLabel('Purchase cost per unit (₹)').fill('80.25');
 await p.getByLabel('Actual batch number').fill('SYN-1');
 await p.getByLabel('Manufacturing month & year').fill('2025-01');
 await p.getByLabel('Expiry month & year').fill('2099-12');
 await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')).entries[0].quantity==='6.5');
 await p.getByRole('button',{name:'Save batch'}).click();
 assert.ok(await p.locator('.batch-card').getByText('Synthetic bottle',{exact:true}).isVisible());
 assert.ok(await p.getByRole('button',{name:'Edit batch'}).isVisible());
 await p.getByRole('button',{name:'Exhibition',exact:true}).click();
 assert.equal(await p.getByLabel('Actual quantity 1').count(),0);
 await p.getByRole('button',{name:'+ Add batch'}).click();
 await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
 await p.getByLabel('Actual quantity 1').fill('2');
 await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')).entries.length===2);
 await p.reload();
 await p.getByRole('button',{name:'Edit batch'}).click();
 assert.equal(await p.getByLabel('Actual quantity 1').inputValue(),'6.5');
 assert.equal(await p.getByLabel('Purchase cost per unit (₹)').inputValue(),'80.25');
 assert.equal(await p.getByLabel('Actual batch number').inputValue(),'SYN-1');
 assert.equal(await p.getByLabel('Manufacturing month & year').inputValue(),'2025-01');
 assert.equal(await p.getByLabel('Expiry month & year').inputValue(),'2099-12');
 await p.getByRole('button',{name:'Exhibition',exact:true}).click();
 assert.equal(await p.getByLabel('Actual quantity 1').inputValue(),'2');
 assert.ok(await p.getByRole('button',{name:'Post all opening stock'}).isDisabled());
 await p.getByText('Existing stock review',{exact:false}).first().click();assert.ok(await p.getByText('1 legacy/unassigned batches').isVisible());
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow at '+width);
 await p.goto('http://127.0.0.1:5179/?other');
 assert.equal(await p.getByLabel('Actual quantity 1').count(),0);
 await p.goto('http://127.0.0.1:5179/');
 await p.getByRole('button',{name:'Edit batch'}).click();
 assert.equal(await p.getByLabel('Actual quantity 1').inputValue(),'6.5');
 await p.getByRole('button',{name:'Save batch'}).click();
 await p.getByRole('button',{name:'+ Add batch'}).click();await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
 await p.getByLabel('Actual batch number').fill('SYN-1');
 assert.ok(await p.getByText('This product and batch already occur',{exact:false}).isVisible());assert.ok(await p.getByRole('button',{name:'Save batch'}).isDisabled());
 p.once('dialog',d=>d.accept());await p.getByRole('button',{name:'Remove',exact:true}).click();
 assert.equal(await p.locator('.batch-card').count(),1);
 console.log(width+'px: separate warehouses, persisted draft, separate account, completed batch card, duplicate warning, posting disabled');
 await p.close();
 }
 // A previous draft can contain several unfinished forms. Keep every row, but only edit one.
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5179/');
  const draft={uid:'fixture',entries:[
   {warehouse:'store',productId:'p',quantity:'1.25000000',unitCost:'80.250',batchNo:'PARTIAL-1',mfgMonth:'',expiryMonth:''},
   {warehouse:'store',productId:'p',quantity:'2',unitCost:'',batchNo:'PARTIAL-2',mfgMonth:'',expiryMonth:''},
   {warehouse:'store',productId:'',quantity:'',unitCost:'',batchNo:'',mfgMonth:'',expiryMonth:''}
  ],note:'Earlier unfinished draft'};
  await p.evaluate(d=>sessionStorage.setItem('wellwith:opening-stock-draft:fixture',JSON.stringify(d)),draft);
  await p.reload();await p.locator('.entry').waitFor();
  assert.equal(await p.locator('.entry').count(),1);
  assert.equal(await p.locator('.batch-card').count(),2);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture'))),draft);
  await p.getByRole('button',{name:'+ Add batch'}).click();await p.getByRole('button',{name:'+ Add batch'}).click();
  assert.equal(await p.locator('.entry').count(),1);
  assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')).entries.length),3);
  await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
  await p.getByLabel('Actual quantity 3').fill('3');
  await p.getByLabel('Purchase cost per unit (₹)').fill('90');
  await p.getByLabel('Actual batch number').fill('NEW');
  await p.getByLabel('Manufacturing month & year').fill('2025-01');
  await p.getByLabel('Expiry month & year').fill('2099-12');
  const editorY=await p.locator('.entry').evaluate(e=>e.getBoundingClientRect().top+scrollY);
  const mfg=await p.getByLabel('Manufacturing month & year').boundingBox(), expiry=await p.getByLabel('Expiry month & year').boundingBox();
  if(width<=640)assert.ok(expiry.y>=mfg.y+mfg.height,'native months overlap '+width);
  await p.getByRole('button',{name:'Save & add next'}).click();
  assert.equal(await p.locator('.entry').count(),1);
  assert.equal(await p.locator('.batch-card').count(),3);
  assert.ok(Math.abs(await p.locator('.entry').evaluate(e=>e.getBoundingClientRect().top+scrollY)-editorY)<2,'editor moved vertically '+width);
  assert.equal(await p.getByRole('combobox',{name:'Product',exact:true}).inputValue(),'');
  await p.waitForFunction(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')).entries.length===4);
  const saved=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture')));
  assert.deepEqual(saved.entries.slice(0,2),draft.entries.slice(0,2));
  assert.deepEqual(saved.entries[2],{warehouse:'store',productId:'p',quantity:'3',unitCost:'90',batchNo:'NEW',mfgMonth:'2025-01',expiryMonth:'2099-12'});
  assert.equal(await p.evaluate(()=>window.__openingCalls?.length??0),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'editor overflow '+width);
  await p.reload();await p.locator('.entry').waitFor();assert.equal(await p.locator('.entry').count(),1);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture'))),saved);
  console.log(width+'px: one stable editor, native month fields, reused blank row, incomplete draft retention, no posting');
  await p.close();
 }
 const preserved=await browser.newPage({viewport:{width:390,height:844}});
 await preserved.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await preserved.goto('http://127.0.0.1:5179/');
 const earlier={uid:'fixture',entries:[{warehouse:'store',productId:'p',quantity:'1.25000000',unitCost:'80.250',batchNo:'OLD-SCHEMA',mfgMonth:'2025-01',expiryMonth:'2099-12'}],note:'Earlier opening draft'};
 await preserved.evaluate(d=>sessionStorage.setItem('wellwith:opening-stock-draft:fixture',JSON.stringify(d)),earlier);await preserved.reload();
 await preserved.getByRole('button',{name:'Edit batch'}).click();
 assert.equal(await preserved.getByLabel('Actual quantity 1').inputValue(),'1.25000000');assert.equal(await preserved.getByLabel('Purchase cost per unit (₹)').inputValue(),'80.250');assert.equal(await preserved.getByLabel('Actual batch number').inputValue(),'OLD-SCHEMA');
 assert.deepEqual(await preserved.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith:opening-stock-draft:fixture'))),earlier);await preserved.close();
 const p=await browser.newPage({viewport:{width:390,height:844}});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5179/');
 await p.getByRole('button',{name:'+ Add batch'}).click();
 await p.getByRole('combobox',{name:'Product',exact:true}).selectOption('p');
 await p.getByLabel('Actual quantity 1').fill('6.5');
 await p.getByLabel('Purchase cost per unit (₹)').fill('80.25');
 await p.getByLabel('Actual batch number').fill('SYN-1');
 await p.getByLabel('Manufacturing month & year').fill('2025-01');
 await p.getByLabel('Expiry month & year').fill('2099-12');
 await p.getByRole('button',{name:'Save batch'}).click();
 for(const name of ['Store','Exhibition','Online']){
  await p.getByRole('button',{name,exact:true}).click();
  await p.getByRole('checkbox',{name:/I counted every physical batch/}).check();
 }
 await p.getByRole('checkbox',{name:/I reviewed the old legacy/}).check();
 assert.ok(await p.getByRole('button',{name:'Post all opening stock'}).isDisabled());
 await p.getByRole('button',{name:'Check opening stock (no changes)'}).click();
 await p.getByText(/Server preview checked/).waitFor();
 assert.deepEqual(await p.evaluate(()=>window.__openingCalls.map(c=>c.action)),['preview']);
 await p.getByRole('checkbox',{name:/Confirm all actual quantities/}).check();
 await p.getByRole('button',{name:'Post all opening stock'}).click();
 await p.getByText(/Opening stock recorded:/).waitFor();
 const calls=await p.evaluate(()=>window.__openingCalls);
 assert.deepEqual(calls.map(c=>c.action),['preview','post']);assert.equal(calls[0].requestId,calls[1].requestId);assert.equal(calls[1].reviewDigest,'a'.repeat(64));
 assert.equal(calls[1].existing[0].expectedQty,0.66666667);assert.equal(calls[1].newBatches[0].unitCost,80.25);
 assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith:opening-stock-draft:fixture')),null);
 await p.reload();await p.getByText(/Opening stock recorded:/).waitFor();
 assert.ok(await p.getByRole('button',{name:'Post all opening stock'}).isDisabled());
 await p.close();
 console.log('390px: explicit read-only preview, same-payload confirmed post, retained confirmation after reload');
}finally{await browser.close();await vite.close();}
