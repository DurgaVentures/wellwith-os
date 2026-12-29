import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5219;
const fixtures=`
const products=[{id:'p',name:'Fixture pack',sku:'PACK-01',category:'Fixture',status:'active',unit:'pack',retailPrice:900,onlinePrice:950,b2bPrice:600,purchaseCost:400,piecesPerPack:10,piecePrice:90,gstRate:5},{id:'q',name:'Fixture second',sku:'PACK-02',category:'Fixture',status:'active',unit:'pcs',retailPrice:300,onlinePrice:330,b2bPrice:250,piecesPerPack:1,piecePrice:0,gstRate:5}];
const customers=[{id:'a',name:'First Fixture',mobile:'9000000001',status:'active',type:'retail'},{id:'b',name:'Second Fixture',mobile:'9000000002',status:'active',type:'retail'}];
const datasets={users:[{id:'fixture',role:new URL(location.href).searchParams.has('editFixture')?'owner':'cashier',status:'active'},{id:'other-fixture',role:'telecaller',status:'active'}],products,customers,posStockBatches:products.map(p=>({id:'batch-'+p.id,productId:p.id,batchNo:'SYN',remainingQty:100,status:'active'})),businessSettings:[{id:'invoice'},{id:'warehouseLocations'}],invoiceSequences:[],leads:[],exhibitionEvents:[],posHeldBills:[],sales:[{id:'saved-fixture',invoiceNo:'ONL-FIXTURE',status:'completed',channel:'online',paymentMode:'Card',paidAmount:950,total:950,items:[{productId:'p',quantity:1,unitPrice:950,masterUnitPrice:950,saleUnit:'pack'}]}]};
const heldDraft={id:'held-fixture',channel:'store',customerName:'Synthetic held draft',customerMobile:'',createdBy:'other-fixture',createdByName:'Other operator',status:'held',cart:[{productId:'p',qty:1,masterPrice:900,unitPrice:900,isFree:false,saleUnit:'pack'}]};
const mockReceipt=()=>JSON.parse(sessionStorage.getItem('fixture-held-server-receipt')||'null');
const records=table=>table==='posHeldBills'&&(window.__fixtureHeldDiscard||window.__fixtureHeldResume)?(mockReceipt()||window.__resumedFixture?[]:[heldDraft]):datasets[table]??[];
export const collection=(_d,table)=>({table,filters:[]});export const doc=(_d,table,id)=>({table,id});export const where=(field,op,value)=>({field,op,value});export const query=(r,...filters)=>({...r,filters});export const limit=(n)=>({n});
export const getDoc=async(r)=>{const v=records(r.table).find(d=>d.id===r.id);return{id:r.id,exists:()=>!!v,data:()=>v??{}};};export const getDocFromServer=getDoc;
export const getDocs=async(r)=>({docs:records(r.table).filter(d=>(r.filters??[]).every(f=>!f.field||f.op!=='=='||d[f.field]===f.value)).map(d=>({id:d.id,data:()=>d}))});export const getDocsFromServer=getDocs;
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{};};
export const serverTimestamp=()=>({seconds:1});export const Timestamp={fromDate:v=>v};export const connectFunctionsEmulator=()=>{};
const assertDiscardPayload=p=>{if(Object.keys(p).sort().join(',')!=='action,heldBillId,requestId,version'||p.heldBillId!==heldDraft.id||p.version!=='a'.repeat(64)||typeof p.requestId!=='string')throw Error('Unexpected discard payload');};
const deny=async()=>{window.__writes=(window.__writes??0)+1;throw Error('No writes allowed in fixture')};export const addDoc=deny,runTransaction=deny,setDoc=deny,updateDoc=deny;export const deleteDoc=async r=>{if(window.__fixtureHeldResume&&r.table==='posHeldBills'&&r.id==='held-fixture'){window.__resumedFixture=true;return;}return deny();};
export const httpsCallable=(_f,name)=>async(payload)=>{
 (window.__calls??=[]).push({name,payload});
 if(name==='saveHeldPosBill'&&window.__fixtureHeldDiscard){
  if(payload.action==='reviewDiscard'){
   if(window.__discardMode==='review-unavailable')throw Object.assign(Error('Review service unavailable'),{code:'functions/unavailable'});
   if(payload.heldBillId!==heldDraft.id||mockReceipt())throw Object.assign(Error('Held bill unavailable'),{code:'functions/not-found'});
   if(window.__holdDiscardReview)await new Promise(resolve=>window.__releaseDiscardReview=resolve);
   return{data:{heldBillId:heldDraft.id,version:'a'.repeat(64)}};
  }
  if(payload.action==='discard'){
   const prior=mockReceipt();if(prior){if(JSON.stringify(prior)!==JSON.stringify(payload))throw new Error('A different discard request was attempted');return{data:{discarded:true,replayed:true,heldBillId:heldDraft.id}};}
   assertDiscardPayload(payload);if(window.__discardMode==='stale')throw Object.assign(Error('Held changed'),{code:'functions/failed-precondition'});
   sessionStorage.setItem('fixture-held-server-receipt',JSON.stringify(payload));
   if(window.__discardMode==='account-save')await new Promise(resolve=>window.__releaseDiscardCommit=resolve);
   if(window.__discardMode==='lost')throw Object.assign(Error('Synthetic lost response'),{code:'functions/unavailable'});
   return{data:{discarded:true,replayed:false,heldBillId:heldDraft.id}};
  }
  throw Error('Unexpected held draft action');
 }
 if(name==='saveCustomerMaster'){
  if(payload.action!=='posQuickSave'||payload.name!=='New Fixture'||payload.mobile!=='9000000003'||payload.channel!=='store')throw Error('Bad fixture request');
  const id='mobile_'+payload.mobile;customers.push({id,name:payload.name,mobile:payload.mobile,status:'active',type:'retail'});return{data:{saved:true,customerId:id,created:true}};
 }
 if(name!=='getPreviousPurchasePrices')throw Error('Only read-only history allowed');
 if(payload.customerId==='b')return{data:{prices:{},actualPrices:[],lookupStatus:'unavailable',message:'Full history requires review.'}};
 const segment=payload.channel==='b2b'?'b2b':'retail',b=segment==='b2b';
 return{data:{prices:{p:{price:b?600:820,originalPrice:b?600:820,source:'wellwith',basis:'invoice'}},actualPrices:[{productId:'p',unit:'pack',unitLabel:'pack',pricePaise:b?58000:68000,source:'wellwith',reviewRequired:false},{productId:'p',unit:'piece',unitLabel:'piece',pricePaise:5500,source:'wellwith',reviewRequired:false}],lookupStatus:'complete',message:''}};
};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'pos-price-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture-data';},load(id){if(id==='\0fixture-data')return fixtures;},transform(source,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import PosHome from './modules/pos/PosHome.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(PosHome,{target:document.getElementById('fixture'),props:new URL(location.href).searchParams.has('editFixture')?{invoiceEdit:{id:'saved-fixture'}}:new URL(location.href).searchParams.has('prefillFixture')?{prefill:{leadId:'old-lead',leadNo:'OLD-LEAD',customerId:'a',name:'First Fixture',mobile:'9000000001',source:'CRM',address:'Prior actor address',campaignId:'old-campaign'}}:{}});`;if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},app={options:{projectId:'demo-pos-price'}},hasConfig=true;`;if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){window.__switchFixtureUser=uid=>{auth.currentUser=uid?{uid}:null;cb(auth.currentUser);};queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;if(id.endsWith('/services/offline/connectivityMonitor.ts'))return `export const createConnectivityMonitor=({onStateChange})=>({start(){onStateChange('online')},stop(){}});`;if(id.endsWith('/services/offline/offlineOrderQueue.ts'))return `export const getOfflineOrderQueue=async()=>[],enqueueOfflineOrder=async()=>{throw Error('Fixture denies queued orders')},getOfflineSaleDocumentId=()=>'',updateOfflineOrder=enqueueOfflineOrder;`;}},svelte()]});await vite.listen();
async function selectStore(p){
 const group=p.getByRole('group',{name:'Sales channel'});await group.getByRole('button',{name:/Store/}).click();
 await p.getByRole('button',{name:'Add Fixture pack to current bill'}).waitFor();
}
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:950}});p.setDefaultTimeout(60000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto(`http://127.0.0.1:${port}/`);
  const channels=p.getByRole('group',{name:'Sales channel'});
  await p.getByText('Choose sales channel to see products and stock.').waitFor();
  assert.equal(await channels.locator('[aria-pressed="true"]').count(),0);
  assert.equal(await p.getByRole('button',{name:'Scan barcode using camera'}).isEnabled(),false);
  assert.equal(await p.getByRole('textbox',{name:'Search products or enter barcode'}).isEnabled(),false);
  assert.equal(await p.getByRole('button',{name:'Add Fixture pack to current bill'}).count(),0);
  await p.keyboard.type('PACK-01');await p.keyboard.press('Enter');
  assert.equal(await p.locator('.cart-row').count(),0);
  await selectStore(p);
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
  assert.equal(await cart.locator('.cart-payment-options button.active').count(),0);
  if(width>=768)assert.equal(await p.getByRole('button',{name:'Review bill & payment'}).isEnabled(),false);
  else {assert.equal(await cart.getByRole('button',{name:/Confirm & complete sale/}).isEnabled(),false);assert.equal(await cart.locator('.payment-confirm-check input').count(),0);}
  await cart.getByRole('button',{name:'UPI',exact:true}).click();
  if(width>=768)await p.getByRole('button',{name:'Review bill & payment'}).click();
  const review=width<768?cart:p.locator('.checkout-sheet');
  await review.getByRole('alert').filter({hasText:'Previous selling price could not be verified'}).waitFor();
  await review.locator('.payment-confirm-check input').check();
  assert.equal(await review.getByRole('button',{name:/Confirm & complete sale/}).isEnabled(),true);
  if(width>=768)await review.getByRole('button',{name:'Back to bill'}).click();
  await cart.getByRole('button',{name:'Remove',exact:true}).click();
  await p.getByText('Choose sales channel to see products and stock.').waitFor();assert.equal(await channels.locator('[aria-pressed="true"]').count(),0);
  await selectStore(p);await p.getByRole('button',{name:'Add Fixture pack to current bill'}).click();if(width<768)await p.locator('.mobile-checkout-button').click();
  assert.equal(await cart.locator('.cart-payment-options button.active').count(),0);
  assert.equal(await p.evaluate(()=>window.__writes??0),0);await p.close();
  const loose=await browser.newPage({viewport:{width,height:950}});loose.setDefaultTimeout(60000);
  await loose.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await loose.goto(`http://127.0.0.1:${port}/`);await selectStore(loose);
  await loose.getByPlaceholder('Search name or mobile…').fill('First Fixture');await loose.getByRole('button',{name:/First Fixture 9000000001/}).click();await loose.getByText('Last billed ₹680.00',{exact:true}).waitFor();
  await loose.getByRole('button',{name:/\+ 1 pc/}).click();if(width<768)await loose.locator('.mobile-checkout-button').click();
  const c=width<768?loose.locator('.mobile-cart-drawer'):loose.locator('.cart-panel');
  await c.getByText(/Last billed:.*55/).waitFor();await c.getByText(/Loose-piece price: review manually/).waitFor();assert.equal(await c.getByLabel('Selling price for Fixture pack').inputValue(),'90');assert.equal(await c.getByRole('button',{name:'Use suggested price'}).count(),0);
  assert.equal(await loose.evaluate(()=>window.__writes??0),0);await loose.close();
  const quick=await browser.newPage({viewport:{width,height:950}});quick.setDefaultTimeout(60000);
  await quick.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await quick.goto(`http://127.0.0.1:${port}/`);
  await selectStore(quick);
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

 // Existing saved channel (held draft) and saved channel/payment (invoice edit) remain explicit.
 for(const width of [390,1280]){
  const p=await browser.newPage({viewport:{width,height:950}});p.setDefaultTimeout(60000);
  await p.addInitScript(()=>{window.__fixtureHeldResume=true;});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/`);
  const channels=p.getByRole('group',{name:'Sales channel'});await channels.getByRole('button',{name:/B2B/}).click();
  const held=p.locator(width<768?'.mobile-held-bills-panel':'.held-bills-panel');await held.locator('summary').click();await held.getByText('Synthetic held draft').waitFor();await held.getByRole('button',{name:'Resume'}).click();
  await p.getByText(/Bill resumed/).waitFor();assert.equal(await channels.getByRole('button',{name:/Store/}).getAttribute('aria-pressed'),'true');
  if(width<768)await p.locator('.mobile-checkout-button').click();
  const cart=width<768?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');
  assert.equal(await cart.getByLabel('Selling price for Fixture pack').inputValue(),'900');
  assert.equal(await cart.locator('.cart-payment-options button.active').count(),0);
  assert.equal(await p.evaluate(()=>window.__resumedFixture),true);assert.equal(await p.evaluate(()=>window.__writes??0),0);await p.close();
  const e=await browser.newPage({viewport:{width,height:950}});e.setDefaultTimeout(60000);
  await e.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await e.goto(`http://127.0.0.1:${port}/?editFixture=1`);
  await e.locator('.invoice-edit-mode-banner > strong').filter({hasText:'Editing ONL-FIXTURE'}).waitFor();
  assert.equal(await e.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Online/}).getAttribute('aria-pressed'),'true');
  const reviewBtn=width<768?e.locator('.mobile-checkout-button'):e.locator('.cart-panel').getByRole('button',{name:'Review correction'});await reviewBtn.click();
  const review=e.locator('.checkout-sheet');await review.getByText('Payment record',{exact:true}).waitFor();assert.equal(await review.getByText('Card',{exact:true}).count(),1);
  await e.evaluate(()=>window.__switchFixtureUser('other-fixture'));
  await e.getByText('Choose sales channel to see products and stock.').waitFor();
  assert.equal(await e.locator('.invoice-edit-mode-banner').count(),0);assert.equal(await e.locator('.checkout-sheet').count(),0);
  assert.equal(await e.locator('.channel-switch [aria-pressed=true]').count(),0);assert.equal(await e.locator('.cart-row').count(),0);
  await selectStore(e);assert.equal(await e.getByText('Editing ONL-FIXTURE',{exact:true}).count(),0);assert.equal(await e.evaluate(()=>window.__writes??0),0);await e.close();
  console.log('PASS saved held channel (no inherited payment), issued edit channel/payment at '+width);
 }

 const prefill=await browser.newPage({viewport:{width:390,height:950}});prefill.setDefaultTimeout(60000);
 await prefill.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await prefill.goto(`http://127.0.0.1:${port}/?prefillFixture=1`);await prefill.getByText(/CRM lead OLD-LEAD loaded/).waitFor();
 assert.equal(await prefill.locator('.channel-switch [aria-pressed=true]').count(),0);
 await prefill.getByRole('group',{name:'Sales channel'}).getByRole('button',{name:/Online/}).click();
 await prefill.locator('.selected-customer').waitFor();
 await prefill.evaluate(()=>window.__switchFixtureUser('other-fixture'));await prefill.getByText('Choose sales channel to see products and stock.').waitFor();
 await selectStore(prefill);assert.equal(await prefill.locator('.selected-customer').count(),0);assert.equal(await prefill.getByPlaceholder('Search name or mobile…').inputValue(),'');assert.equal(await prefill.evaluate(()=>window.__writes??0),0);await prefill.close();
 console.log('PASS old CRM prefill and prior issued edit discarded on UID switch, explicit new channel required');

 // Actual POS discard interaction, with mock receipt persistence across page
 // refresh and hard denial of all direct browser Firestore writes.
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:950}});p.setDefaultTimeout(20000);
  await p.addInitScript(()=>{window.__fixtureHeldDiscard=true;window.__discardMode='lost';});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/`);
  const held=p.locator(width<=760?'.mobile-held-bills-panel':'.held-bills-panel');await held.locator('summary').click();await held.getByText('Synthetic held draft').waitFor();
  const discard=held.getByRole('button',{name:'Discard held bill'}),resume=held.getByRole('button',{name:'Resume'});
  await p.waitForFunction(()=>[...document.querySelectorAll('.held-bill-discard')].some(e=>e.getClientRects().length&&!e.disabled));
  p.once('dialog',d=>d.dismiss());await discard.click();await p.waitForFunction(()=>window.__calls?.some(c=>c.payload?.action==='reviewDiscard'));await discard.isEnabled();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload?.action==='discard').length),0);await held.getByText('Synthetic held draft').waitFor();
  // Unrelated cart is left in place even while the discard receipt is uncertain.
  await selectStore(p);await p.getByRole('button',{name:'Add Fixture pack to current bill'}).click();
  p.once('dialog',d=>d.accept());await discard.click();await p.getByText('Held bill discard awaiting confirmation.',{exact:false}).waitFor();await p.getByText('Discard outcome not confirmed. Retry the same saved request.').waitFor();
  assert.equal(await resume.isEnabled(),false);assert.equal(await discard.isEnabled(),false);
  const marker=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture')));assert.deepEqual(Object.keys(marker).sort(),['payload','uid']);assert.equal(marker.uid,'fixture');assert.deepEqual(Object.keys(marker.payload).sort(),['action','heldBillId','requestId','version']);assert.equal(marker.payload.heldBillId,'held-fixture');
  assert.equal(await p.evaluate(()=>window.__writes??0),0);
  const cart=width<=760?p.locator('.mobile-cart-drawer'):p.locator('.cart-panel');if(width<=760)await p.locator('.mobile-checkout-button').click();
  assert.equal(await cart.getByLabel('Selling price for Fixture pack').inputValue(),'900');
  // Refresh after server commit but lost response. Only the same stored request
  // may retry; the server's draft no longer appears and is never recreated.
  await p.reload();await p.getByRole('button',{name:'Retry same discard'}).waitFor();await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Retry same discard'&&!e.disabled));
  await p.getByRole('button',{name:'Retry same discard'}).click();await p.getByText('Held bill discarded.',{exact:true}).waitFor();
  assert.deepEqual(await p.evaluate(()=>window.__calls.find(c=>c.payload?.action==='discard').payload),marker.payload);assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture')),null);assert.equal(await p.evaluate(()=>window.__writes??0),0);
  console.log('PASS held discard confirm/cancel, unchanged cart, lost-response receipt retry across refresh, no direct writes at '+width);await p.close();
 }
 // Storage failure and stale review must fail safe; a changed account cannot
 // complete an old in-flight review or erase another account's recovery marker.
 for(const mode of ['storage','stale','account','invalid-marker','review-unavailable']){
  const p=await browser.newPage({viewport:{width:390,height:950}});p.setDefaultTimeout(20000);
  await p.addInitScript(mode=>{window.__fixtureHeldDiscard=true;window.__discardMode=mode;if(mode==='storage'){const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k.startsWith('wellwith-pos-held-discard-v1:'))throw Error('Storage unavailable');return old.call(this,k,v);};}if(mode==='account')window.__holdDiscardReview=true;if(mode==='invalid-marker')sessionStorage.setItem('wellwith-pos-held-discard-v1:fixture','not json');},mode);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(`http://127.0.0.1:${port}/`);const held=p.locator('.mobile-held-bills-panel');await held.locator('summary').click();await held.getByText('Synthetic held draft').waitFor();
  if(mode==='invalid-marker'){await p.getByText(/Held draft recovery unavailable/).waitFor();assert.equal(await held.getByRole('button',{name:'Discard held bill'}).isEnabled(),false);assert.equal(await held.getByRole('button',{name:'Resume'}).isEnabled(),false);}
  else{
   await p.waitForFunction(()=>[...document.querySelectorAll('.held-bill-discard')].some(e=>e.getClientRects().length&&!e.disabled));
   if(!['account','review-unavailable'].includes(mode))p.once('dialog',d=>d.accept());
   await held.getByRole('button',{name:'Discard held bill'}).click();
   if(mode==='review-unavailable')await p.getByText('Review service unavailable',{exact:true}).waitFor();
   if(mode==='storage')await p.getByText(/Discard not sent: recovery storage is unavailable/).waitFor();
   if(mode==='stale'){await p.getByText(/Held bill changed or is no longer available/).waitFor();await held.getByText('Synthetic held draft').waitFor();assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture')),null);}
   if(mode==='account'){await p.waitForFunction(()=>typeof window.__releaseDiscardReview==='function');await p.evaluate(()=>{window.__switchFixtureUser('other-fixture');window.__releaseDiscardReview();});await p.waitForFunction(()=>window.__calls?.some(c=>c.payload?.action==='reviewDiscard'));await p.getByText('Choose sales channel to see products and stock.').waitFor();assert.equal(await p.evaluate(()=>sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture')),null);}
  }
  assert.equal(await p.evaluate(()=>window.__calls?.filter(c=>c.payload?.action==='discard').length??0),mode==='stale'?1:0);assert.equal(await p.evaluate(()=>window.__writes??0),0);console.log('PASS held discard '+mode+' is fail-closed with no direct writes');await p.close();
 }

 const switched=await browser.newPage({viewport:{width:390,height:950}});switched.setDefaultTimeout(20000);
 await switched.addInitScript(()=>{window.__fixtureHeldDiscard=true;window.__discardMode='account-save';});
 await switched.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await switched.goto(`http://127.0.0.1:${port}/`);
 const sh=switched.locator('.mobile-held-bills-panel');await sh.locator('summary').click();await sh.getByText('Synthetic held draft').waitFor();await switched.waitForFunction(()=>[...document.querySelectorAll('.held-bill-discard')].some(e=>e.getClientRects().length&&!e.disabled));
 switched.once('dialog',d=>d.accept());await sh.getByRole('button',{name:'Discard held bill'}).click();await switched.waitForFunction(()=>typeof window.__releaseDiscardCommit==='function');
 const previous=await switched.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture')));
 await switched.evaluate(()=>{window.__switchFixtureUser('other-fixture');window.__releaseDiscardCommit();});assert.equal(await switched.getByRole('button',{name:'Retry same discard'}).count(),0);
 assert.deepEqual(await switched.evaluate(()=>JSON.parse(sessionStorage.getItem('wellwith-pos-held-discard-v1:fixture'))),previous);assert.equal(await switched.evaluate(()=>sessionStorage.getItem('wellwith-pos-held-discard-v1:other-fixture')),null);
 await switched.evaluate(()=>window.__switchFixtureUser('fixture'));await switched.getByRole('button',{name:'Retry same discard'}).waitFor();await switched.waitForFunction(()=>[...document.querySelectorAll('button')].some(e=>e.textContent.trim()==='Retry same discard'&&!e.disabled));
 await switched.getByRole('button',{name:'Retry same discard'}).click();await switched.getByText('Held bill discarded.',{exact:true}).waitFor();
 assert.deepEqual(await switched.evaluate(()=>window.__calls.filter(c=>c.payload?.action==='discard').map(c=>c.payload)),[previous.payload,previous.payload]);assert.equal(await switched.evaluate(()=>window.__writes??0),0);await switched.close();console.log('PASS held discard committed response after account switch preserves owner marker and same-request replay only');
}finally{await browser.close();await vite.close();}

