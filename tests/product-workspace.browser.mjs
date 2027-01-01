import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const shell=readFileSync('src/app/AppShell.svelte','utf8');
assert.match(shell,/products: \(\) => import\('\.\.\/modules\/products\/ProductWorkspace\.svelte'\)/);
assert.match(shell,/productCategories: \(\) => import\('\.\.\/modules\/products\/ProductWorkspace\.svelte'\)/);
assert.ok(readFileSync(new URL('../src/app/workspaceNavigation.ts',import.meta.url),'utf8').includes("item.key==='productCategories'&&canAccessModule(role,'products')"));
assert.ok(shell.includes('isProductModule(active)&&moduleLoaders[active]'));
const fixture=`
const categories=[{id:'c1',name:'Juice'}];
const products=[{id:'p1',sku:'P-1',name:'Synthetic Pulp',category:'Juice',gstRate:5,unit:'bottle',retailPrice:750,purchaseCost:450,mrp:800,onlinePrice:750,minimumOnlinePrice:700,status:'active',updatedAt:{seconds:1730000000,nanoseconds:0}}];
export const collection=(_db,name)=>name;
export const doc=(_db,name,id)=>name+'/'+id;
export const getDoc=async()=>({exists:()=>true,data:()=>({role:new URLSearchParams(location.search).get('role'),status:'active'})});
export const getDocs=async(name)=>({docs:(name==='productCategories'?categories:products).map(x=>({id:x.id,data:()=>x}))});
export const httpsCallable=(_f,name)=>async(payload)=>{(window.__calls??=[]).push({name,payload});if(name==='createProductCategory'){categories.push({id:'c2',name:payload.name});return {data:{created:true,id:'c2'}};}throw Error('Unexpected callable '+name);};
`;
const port=5197;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'product-workspace-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore'||id==='firebase/functions')return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import ProductWorkspace from './modules/products/ProductWorkspace.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';const p=new URLSearchParams(location.search);mount(ProductWorkspace,{target:document.getElementById('fixture'),props:{role:p.get('role'),initialModule:p.get('module')||'products'}});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},hasConfig=true;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
}},svelte()]});await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function pageFor(role,width,module='products'){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(15000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/?role=${role}&module=${module}`);return p;}
try{
 for(const role of ['super_admin','owner','manager','inventory_manager'])for(const width of [320,390,768,1280]){
  const p=await pageFor(role,width);await p.locator('.catalog-card').first().waitFor();
  const nav=p.getByRole('navigation',{name:'Product Master sections'}),products=nav.getByRole('button',{name:'Products',exact:true}),cats=nav.getByRole('button',{name:'Categories',exact:true});
  assert.equal(await nav.getByRole('button').count(),2);assert.equal(await products.getAttribute('aria-pressed'),'true');
  await p.getByRole('button',{name:'Add product',exact:false}).click();assert.ok(await cats.isDisabled());await p.getByRole('button',{name:'Cancel',exact:true}).click();assert.ok(await cats.isEnabled());
  await cats.click();await p.locator('.category-item').first().waitFor();assert.equal(await p.locator('.catalog-card').count(),0);assert.equal(await cats.getAttribute('aria-pressed'),'true');
  await p.getByRole('button',{name:'Add category',exact:false}).click();await p.getByLabel('Category name',{exact:true}).fill('New synthetic category');assert.ok(await products.isDisabled());
  if(role==='owner'&&width===390){await p.locator('.category-editor').getByRole('button',{name:'Add category',exact:false}).click();await p.getByText('Category added.').waitFor();assert.deepEqual(await p.evaluate(()=>window.__calls),[{name:'createProductCategory',payload:{name:'New synthetic category'}}]);}
  else{await p.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await p.evaluate(()=>window.__calls?.length??0),0);}
  assert.ok(await products.isEnabled());await products.click();await p.locator('.catalog-card').first().waitFor();
  if(role==='owner'&&width===390){await p.getByRole('button',{name:'Add product',exact:false}).click();assert.ok(await p.getByRole('option',{name:'New synthetic category',exact:true}).count());await p.getByRole('button',{name:'Cancel',exact:true}).click();}
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.close();
  const legacy=await pageFor(role,width,'productCategories');await legacy.locator('.category-item').first().waitFor();assert.equal(await legacy.getByRole('navigation',{name:'Product Master sections'}).getByRole('button',{name:'Categories',exact:true}).getAttribute('aria-pressed'),'true');assert.ok(await legacy.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await legacy.close();
  console.log(role+' '+width+'px: single workspace, draft protected, authorized legacy destination, no overflow');
 }
 for(const role of ['cashier','accounts','dispatch','hr','marketing','telecaller','unknown'])for(const module of ['products','productCategories']){
  const p=await pageFor(role,390,module);await p.getByRole('alert').filter({hasText:'Your assigned role does not have access to Product Master.'}).waitFor();assert.equal(await p.getByRole('navigation',{name:'Product Master sections'}).count(),0);assert.equal(await p.locator('.catalog-card,.category-item').count(),0);assert.equal(await p.evaluate(()=>window.__calls?.length??0),0);await p.close();
 }
 console.log('Denied/unknown roles: both destinations blocked; no calls.');
}finally{await browser.close();await vite.close();}

