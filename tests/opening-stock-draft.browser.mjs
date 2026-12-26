import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5179,strictPort:true},plugins:[{name:'opening-stock-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Opening from './modules/inventory/OpeningStock.svelte';import './styles/global.css';mount(Opening,{target:document.getElementById('app'),props:{products:[{id:'p',name:'Synthetic bottle',sku:'B',purchaseCost:100}],batches:[{id:'old',productId:'p',warehouseId:'',warehouseType:'',remainingQty:0.66666667,unitCost:75,batchNo:'L1',expiryDate:'2099-12-31',status:'active',productName:'Synthetic bottle'}],reload:async()=>{}}});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:location.search.includes('other')?'other':'fixture'}},functions=null;`;
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,1280]){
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
 assert.ok(await p.getByRole('button',{name:'Posting not yet enabled'}).isDisabled());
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
}finally{await browser.close();await vite.close();}
