import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5219;
const fixtures=`
const products=[{id:'p',name:'Fixture pack',sku:'PACK-01',category:'Fixture',status:'active',unit:'pack',retailPrice:900,onlinePrice:950,b2bPrice:600,purchaseCost:400,piecesPerPack:10,piecePrice:90,gstRate:5},{id:'q',name:'Fixture second',sku:'PACK-02',category:'Fixture',status:'active',unit:'pcs',retailPrice:300,onlinePrice:330,b2bPrice:250,piecesPerPack:1,piecePrice:0,gstRate:5}];
const customers=[{id:'a',name:'First Fixture',mobile:'9000000001',status:'active',type:'retail'},{id:'b',name:'Second Fixture',mobile:'9000000002',status:'active',type:'retail'}];
const datasets={users:[{id:'fixture',role:'cashier',status:'active'}],products,customers,posStockBatches:products.map(p=>({id:'batch-'+p.id,productId:p.id,batchNo:'SYN',remainingQty:100,status:'active'})),businessSettings:[{id:'invoice'},{id:'warehouseLocations'}],invoiceSequences:[],leads:[],exhibitionEvents:[],posHeldBills:[]};
export const collection=(_d,table)=>({table,filters:[]});export const doc=(_d,table,id)=>({table,id});export const where=(field,op,value)=>({field,op,value});export const query=(r,...filters)=>({...r,filters});export const limit=(n)=>({n});
export const getDoc=async(r)=>{const v=(datasets[r.table]??[]).find(d=>d.id===r.id);return{id:r.id,exists:()=>!!v,data:()=>v??{}};};export const getDocFromServer=getDoc;
export const getDocs=async(r)=>({docs:(datasets[r.table]??[]).filter(d=>(r.filters??[]).every(f=>!f.field||f.op!=='=='||d[f.field]===f.value)).map(d=>({id:d.id,data:()=>d}))});export const getDocsFromServer=getDocs;
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{};};
export const serverTimestamp=()=>({seconds:1});export const Timestamp={fromDate:v=>v};export const connectFunctionsEmulator=()=>{};
const deny=async()=>{window.__writes=(window.__writes??0)+1;throw Error('No writes allowed in fixture')};export const addDoc=deny,deleteDoc=deny,runTransaction=deny,setDoc=deny,updateDoc=deny;
export const httpsCallable=(_f,name)=>async(payload)=>{
 (window.__calls??=[]).push({name,payload});
 if(name==='saveCustomerMaster'){
  if(payload.action!=='posQuickSave'||payload.name!=='New Fixture'||payload.mobile!=='9000000003'||payload.channel!=='store')throw Error('Bad fixture request');
  const id='mobile_'+payload.mobile;customers.push({id,name:payload.name,mobile:payload.mobile,status:'active',type:'retail'});return{data:{saved:true,customerId:id,created:true}};
 }
 if(name!=='getPreviousPurchasePrices')throw Error('Only read-only history allowed');
 if(payload.customerId==='b')return{data:{prices:{},actualPrices:[],lookupStatus:'unavailable',message:'Full history requires review.'}};
 const segment=payload.channel==='b2b'?'b2b':'retail',b=segment==='b2b';
 return{data:{prices:{p:{price:b?600:820,originalPrice:b?600:820,source:'wellwith',basis:'invoice'}},actualPrices:[{productId:'p',unit:'pack',unitLabel:'pack',pricePaise:b?58000:68000,source:'wellwith',reviewRequired:false},{productId:'p',unit:'piece',unitLabel:'piece',pricePaise:5500,source:'wellwith',reviewRequired:false}],lookupStatus:'complete',message:''}};
};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'pos-price-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import PosHome from './modules/pos/PosHome.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(PosHome,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},app={options:{projectId:'demo-pos-price'}},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;if(id.endsWith('/services/offline/connectivityMonitor.ts'))return `export const createConnectivityMonitor=({onStateChange})=>({start(){onStateChange('online')},stop(){}});`;if(id.endsWith('/services/offline/offlineOrderQueue.ts'))return `export const getOfflineOrderQueue=async()=>[],enqueueOfflineOrder=async()=>{throw Error('Fixture denies queued orders')},getOfflineSaleDocumentId=()=>'',updateOfflineOrder=enqueueOfflineOrder;`;}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:950}});p.setDefaultTimeout(60000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto(`http://127.0.0.1:${port}/`);
  await p.getByRole('button',{name:'Add Fixture pack to current bill'}).waitFor();
  await p.getByPlaceholder('Search name or mobile…').fill('First Fixture');
  await p.getByRole('button',{name:/First Fixture 9000000001/}).click();
  await p.getByText('Last billed ₹680.00',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Add Fixture pack to current bill'}).click();
  // Responsive mobile drawer and desktop bill show the same distinction.
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  await cart.getByText(/Last billed:.*680/).waitFor();await cart.getByText(/Suggested next price:.*820/).waitFor();
  const price=cart.getByLabel('Selling price for Fixture pack');assert.equal(await price.inputValue(),'820');
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),`overflow ${width}`);
  if(process.env.SCREENSHOT_DIR)await p.screenshot({path:`${process.env.SCREENSHOT_DIR}/pos-prior-${width}.png`});
  if(width<768)await p.getByRole('button',{name:'Close cart'}).click();
  await p.getByRole('button',{name:'Change',exact:true}).click();
  await p.getByPlaceholder('Search name or mobile…').fill('Second Fixture');await p.getByRole('button',{name:/Second Fixture 9000000002/}).click();
  await p.locator('.previous-price-state').filter({hasText:'Full history requires review.'}).first().waitFor({state:'attached'});
  // Existing automatic price must reset to master on customer change.
  if(width<768)await p.locator('.mobile-checkout-button').click();
  assert.equal(await cart.getByLabel('Selling price for Fixture pack').inputValue(),'900');
  assert.equal(await cart.getByText(/Last billed:/).count(),0);
  // A manually entered price survives a failed history retry.
  await cart.getByLabel('Selling price for Fixture pack').fill('935');
  const retry=width<768?cart.getByRole('button',{name:'Retry',exact:true}):p.locator('.product-panel').getByRole('button',{name:'Retry',exact:true});
  await retry.click();await p.locator('.previous-price-state').filter({hasText:'Full history requires review.'}).first().waitFor({state:'attached'});
  assert.equal(await cart.getByLabel('Selling price for Fixture pack').inputValue(),'935');
  // Final review warns before submission but does not block intentional
  // billing. Never click the actual completion action in this fixture.
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  const review=width<768?cart:p.locator('.checkout-sheet');
  await review.getByRole('alert').filter({hasText:'Previous selling price could not be verified'}).waitFor();
  await review.locator('.payment-confirm-check input').check();
  assert.equal(await review.getByRole('button',{name:/Confirm & complete sale/}).isEnabled(),true);
  assert.equal(await p.evaluate(()=>window.__writes??0),0);await p.close();
  const loose=await browser.newPage({viewport:{width,height:950}});loose.setDefaultTimeout(60000);
  await loose.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await loose.goto(`http://127.0.0.1:${port}/`);
  await loose.getByPlaceholder('Search name or mobile…').fill('First Fixture');await loose.getByRole('button',{name:/First Fixture 9000000001/}).click();await loose.getByText('Last billed ₹680.00',{exact:true}).waitFor();
  await loose.getByRole('button',{name:/\+ 1 pc/}).click();if(width<768)await loose.locator('.mobile-checkout-button').click();
  const c=width<768?loose.locator('.mobile-cart-drawer'):loose.locator('.cart-panel');
  await c.getByText(/Last billed:.*55/).waitFor();await c.getByText(/Loose-piece price: review manually/).waitFor();assert.equal(await c.getByLabel('Selling price for Fixture pack').inputValue(),'90');assert.equal(await c.getByRole('button',{name:'Use suggested price'}).count(),0);
  assert.equal(await loose.evaluate(()=>window.__writes??0),0);await loose.close();
  const quick=await browser.newPage({viewport:{width,height:950}});quick.setDefaultTimeout(60000);
  await quick.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await quick.goto(`http://127.0.0.1:${port}/`);
  await quick.getByRole('button',{name:'Add Fixture pack to current bill'}).waitFor();
  await quick.getByRole('button',{name:'＋ Add details'}).click();
  const save=quick.getByRole('button',{name:'＋ Save customer'});
  assert.equal(await save.isEnabled(),false);
  await quick.getByLabel('Customer name',{exact:true}).fill('New Fixture');
  assert.equal(await save.isEnabled(),false);
  await quick.getByLabel('Customer mobile',{exact:true}).fill('+91 90000 00003');
  await save.click();
  await quick.locator('.selected-customer').getByText('New Fixture',{exact:true}).waitFor();
  assert.equal(await quick.evaluate(()=>window.__calls.filter(x=>x.name==='saveCustomerMaster').length),1);
  assert.equal(await quick.evaluate(()=>window.__writes??0),0);
  assert.ok(await quick.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await quick.getByRole('button',{name:'Add Fixture pack to current bill'}).click();
  if(width<768)await quick.locator('.mobile-checkout-button').click();
  const qc=width<768?quick.locator('.mobile-cart-drawer'):quick.locator('.cart-panel');
  await qc.getByLabel('Other payment methods').selectOption('Credit');
  await qc.getByLabel('Credit due date').waitFor();
  if(width>=768)await qc.getByRole('button',{name:'Review bill & payment'}).click();
  const qreview=width<768?qc:quick.locator('.checkout-sheet');
  await qreview.getByText('Credit sale',{exact:true}).waitFor();
  assert.equal(await qreview.getByRole('button',{name:/Confirm & complete sale/}).isEnabled(),true);
  assert.equal(await quick.evaluate(()=>window.__writes??0),0);
  await quick.close();
  console.log('PASS POS quick customer save and credit review at '+width);
  console.log('PASS POS exact invoice/next price, customer switch, unavailable, piece manual at '+width);
 }
}finally{await browser.close();await vite.close();}

