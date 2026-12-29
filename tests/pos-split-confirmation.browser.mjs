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
 (window.__calls??=[]).push({name,payload});if(name!=='getPreviousPurchasePrices')throw Error('Only read-only history allowed');
 if(payload.customerId==='b')return{data:{prices:{},actualPrices:[],lookupStatus:'unavailable',message:'Full history requires review.'}};
 const segment=payload.channel==='b2b'?'b2b':'retail',b=segment==='b2b';
 return{data:{prices:{p:{price:b?600:820,originalPrice:b?600:820,source:'wellwith',basis:'invoice'}},actualPrices:[{productId:'p',unit:'pack',unitLabel:'pack',pricePaise:b?58000:68000,source:'wellwith',reviewRequired:false},{productId:'p',unit:'piece',unitLabel:'piece',pricePaise:5500,source:'wellwith',reviewRequired:false}],lookupStatus:'complete',message:''}};
};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'pos-price-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import PosHome from './modules/pos/PosHome.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(PosHome,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},app={options:{projectId:'demo-pos-price'}},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;if(id.endsWith('/services/offline/connectivityMonitor.ts'))return `export const createConnectivityMonitor=({onStateChange})=>({start(){onStateChange('online')},stop(){}});`;if(id.endsWith('/services/offline/offlineOrderQueue.ts'))return `export const getOfflineOrderQueue=async()=>[],enqueueOfflineOrder=async()=>{throw Error('Fixture denies queued orders')},getOfflineSaleDocumentId=()=>'',updateOfflineOrder=enqueueOfflineOrder;`;}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});

try {
 for(const width of [390,1280]){
  const p=await browser.newPage({viewport:{width,height:950},serviceWorkers:'block'});
  p.setDefaultTimeout(60000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/');
  await p.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Store/}).click();
  await p.getByRole('button',{name:'Add Fixture pack to current bill'}).click();
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  await cart.getByLabel('Other payment methods').selectOption('Split');
  const amounts=cart.locator('.split-payment-row input[type=number]');
  const review=width<768?cart:p.locator('.checkout-sheet');
  const checkbox=review.locator('.payment-confirm-check input');
  const confirm=review.getByRole('button',{name:/Confirm & complete sale/});
  await amounts.nth(0).fill('400');await amounts.nth(1).fill('499');
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  assert.equal(await checkbox.count(),1);
  assert.equal(await confirm.isEnabled(),false);await checkbox.check();
  assert.equal(await confirm.isEnabled(),false,'Unbalanced split should remain blocked after acknowledgment');
  if(width>=768)await review.getByRole('button',{name:'Back to bill',exact:true}).click();
  await amounts.nth(1).fill('500');
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  assert.equal(await checkbox.isChecked(),false,'Payment edit must reset acknowledgment');
  assert.equal(await confirm.isEnabled(),false);
  await checkbox.check();assert.equal(await confirm.isEnabled(),true);
  await checkbox.uncheck();assert.equal(await confirm.isEnabled(),false);
  if(width>=768)await review.getByRole('button',{name:'Back to bill',exact:true}).click();
  for(const mode of ['Cash','UPI','Card']){
   await cart.getByRole('button',{name:mode,exact:true}).click();
   if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
   assert.equal(await checkbox.count(),1);assert.equal(await checkbox.isChecked(),false);
   assert.equal(await confirm.isEnabled(),false);await checkbox.check();assert.equal(await confirm.isEnabled(),true);
   if(width>=768)await review.getByRole('button',{name:'Back to bill',exact:true}).click();
  }
  assert.equal(await p.evaluate(()=>window.__writes??0),0);
  await p.close(); console.log('PASS POS '+width+'px: balanced/unbalanced Split, acknowledgment reset and Cash/UPI/Card confirmation; zero writes');
 }
}finally{await browser.close();await vite.close();}
