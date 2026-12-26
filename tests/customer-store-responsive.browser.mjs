import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const fixture={
 customer:{name:'Fixture Shopper',mobile:'9999990000',shippingAddress:'Fixture address 12',city:'Mangaluru',state:'Karnataka',pincode:'575002'},
 products:[
  {id:'p1',sku:'PULP-01',name:'Sea Buckthorn Pulp',category:'Juice',description:'Fixture product description.',imageUrl:'',unit:'bottle',price:700,minimumOnlinePrice:650,retailPrice:800,isCustomerPrice:true,healthConcernTags:['general-nutrition']},
  {id:'p2',sku:'OIL-02',name:'Hair Oil',category:'Hair care',description:'Fixture oil.',imageUrl:'',unit:'bottle',price:350,minimumOnlinePrice:350,retailPrice:399}
 ],
 history:[{id:'hist1',invoiceNo:'EX-FIXTURE',date:'2026-12-22T12:00:00Z',total:700,status:'Completed',channel:'exhibition',purchaseLocation:'Fixture',items:[{name:'Sea Buckthorn Pulp',quantity:1,unitPrice:700,lineTotal:700,reorderProductId:'p1'}]}],
 orders:[{id:'ord1',invoiceNo:'ONL-FIXTURE',total:700,status:'delivered',paymentStatus:'paid',createdAt:'2026-12-22T13:00:00Z',items:[{productId:'p1',name:'Sea Buckthorn Pulp',quantity:1,unitPrice:700,lineTotal:700}]}],
 recentlyPurchasedProductIds:['p1']
};
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5188,strictPort:true},optimizeDeps:{exclude:['firebase/auth','firebase/functions']},plugins:[{
 name:'store-responsive-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/auth'||id==='firebase/functions')return '\0fixture:'+id;},
 load(id){
  if(id==='\0fixture:firebase/auth')return `export function onAuthStateChanged(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}export async function signInWithCustomToken(auth){auth.currentUser={uid:'fixture'};}export async function signOut(auth){auth.currentUser=null;}`;
  if(id==='\0fixture:firebase/functions')return `const fixture=${JSON.stringify(fixture)};export const httpsCallable=(_,name)=>async(args)=>{window.__calls.push({name,args});if(name==='checkCustomerStoreMobile')return {data:{registered:true,pinConfigured:true}};if(name==='customerStoreLogin')return {data:{customToken:'fixture',mustChangePin:false}};if(name==='getCustomerStoreData')return {data:fixture};if(name==='manageCustomerStoreCommunicationPreferences'){const empty={appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false};if(args.action==='save'){if(window.__preferenceSaveFailure==='before')throw new Error('Fixture connection interrupted');window.__choice={version:1,revision:(window.__choice?.revision??0)+1,recorded:true,choices:args.choices,whatsappVerification:'separate_verification_required'};if(window.__preferenceSaveFailure==='after')throw new Error('Fixture response lost');}return {data:window.__choice??{version:1,revision:0,recorded:false,choices:empty,whatsappVerification:'separate_verification_required'}};}if(name==='getCustomerStoreRecommendation')return {data:{recommendation:null}};if(name==='createCustomerCheckoutOrder')return {data:{internalOrderId:'fixture',razorpayOrderId:'order_fixture',amount:70000,currency:'INR',keyId:'fixture',customerName:'Fixture Shopper',customerMobile:'9999990000'}};return {data:{tickets:[]}};};`;
 },
 transform(_,id){
  if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import App from './app/App.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(App,{target:document.getElementById('app')});`;
  if(id.endsWith('/src/app/AppShell.svelte'))return `<p>Staff fixture not used</p>`;
  if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:new URLSearchParams(location.search).has('signedin')?{uid:'fixture'}:null};export const functions={};`;
  if(id.endsWith('/modules/customerStore/customerPush.ts'))return `export async function reconcileStorePushBinding(){}export async function disableStorePush(){}export async function storePushSupported(){return true}export async function readStorePush(){return {enabled:true,marketing:false,bindingId:'fixture'}}export async function enableStorePush(){throw new Error('Unexpected fixture push')}`;
 }
},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1024,1440]){
  const page=await browser.newPage({viewport:{width,height:850}});
  page.setDefaultTimeout(20000);
  await page.addInitScript(()=>{window.__calls=[];window.Razorpay=class{constructor(options){window.__checkout=options;}on(){}open(){window.__opened=true;}};});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  const fit=async(label)=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),width+'px overflow: '+label);
  await page.goto('http://127.0.0.1:5188/?store=1');
  await page.getByLabel('Mobile number').fill('9999990000');await fit('mobile login');
  await page.getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByLabel('4-digit PIN').fill('1234');await fit('PIN');
  await page.getByRole('button',{name:'Sign in',exact:true}).click();
  await page.getByText('Welcome, Fixture').waitFor();await fit('home');
  const preferences=page.getByRole('dialog',{name:'Choose how we keep in touch'});await preferences.waitFor();assert.equal(await preferences.getByRole('checkbox').count(),4);for(const input of await preferences.getByRole('checkbox').all())assert.equal(await input.isChecked(),false);await fit('first-login communication choices');
  await preferences.getByRole('button',{name:'No thanks, turn off all'}).click();await preferences.waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});
  await page.getByRole('button',{name:'Search for a product'}).click();
  await page.getByRole('textbox',{name:'Search products'}).fill('pulp sea');
  await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Hair Oil',exact:true}).count(),0);
  await fit('catalogue');await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();await fit('product');
  await page.getByRole('button',{name:'Add to cart'}).click();
  await page.getByRole('button',{name:/View cart/}).click();
  await page.getByRole('heading',{name:'Order summary'}).waitFor();await fit('checkout');
  assert.match(await page.locator('.payable').innerText(),/700/);
  await page.getByRole('button',{name:/Pay ₹700/}).click();
  await page.waitForFunction(()=>window.__opened===true);
  const checkout=await page.evaluate(()=>window.__calls.find(c=>c.name==='createCustomerCheckoutOrder')?.args);
  assert.equal(checkout.expectedAmountPaise,70000);assert.deepEqual(checkout.items,[{productId:'p1',quantity:1}]);
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='verifyCustomerCheckoutPayment')),false);
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'});
  await nav.getByRole('button',{name:/Orders/}).click();await page.getByText('EX-FIXTURE').waitFor();await fit('orders');
  await page.getByRole('button',{name:/View invoice/}).last().click();await page.getByText('Purchased items',{exact:true}).last().waitFor();
  await page.locator('.customer-order-premium').first().getByRole('button',{name:/Buy again/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/1,400/);await fit('quick reorder');
  await nav.getByRole('button',{name:/Orders/}).click();await page.locator('.history-order-premium').getByRole('button',{name:/Buy again/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/2,100/);await fit('historical reorder');
  await nav.getByRole('button',{name:'Account'}).click();await page.getByRole('heading',{name:'My profile'}).waitFor();await fit('profile');
  const profilePrefs=page.getByRole('region',{name:'Communication preferences'});await profilePrefs.getByRole('checkbox',{name:/Invoices and order updates/}).check();await profilePrefs.getByRole('checkbox',{name:/Order and support alerts/}).check();await profilePrefs.getByRole('button',{name:'Save preferences'}).click();await profilePrefs.getByText('Your communication choices have been saved.').waitFor();assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:true,appOffers:false,whatsappService:true,whatsappOffers:false});assert.equal(await page.evaluate(()=>window.__choice.whatsappVerification),'separate_verification_required');
  const other=width<=760?page.getByRole('navigation',{name:'More store options'}):nav;
  await other.getByRole('button',{name:'Support'}).click();await page.getByRole('heading',{name:'My support tickets'}).waitFor();await fit('support');
  await other.getByRole('button',{name:'Learn'}).click();await page.getByRole('heading',{name:'Knowledge library'}).waitFor();await fit('learn');
  await other.getByRole('button',{name:width<=760?'Shop by concern':'Shop by health concern'}).click();await page.getByRole('button',{name:/General nutrition/}).click();await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();await fit('health product');await page.getByRole('button',{name:/Back to topics/}).click();await page.getByRole('heading',{name:'Shop by health concern'}).waitFor();await fit('health discovery');
  await page.goto('http://127.0.0.1:5188/?store=1&policy=privacy');await page.getByRole('heading',{name:'Privacy Policy',exact:true}).waitFor();assert.match(await page.locator('.effective-date').innerText(),/26 December 2026/);await fit('privacy');
  await page.getByRole('navigation',{name:'Policies'}).getByRole('link',{name:'Shipping & Delivery'}).click();await page.locator('.policy-document h2').waitFor();assert.match(await page.locator('.policy-document h2').innerText(),/Shipping/);await fit('shipping policy');
  await page.goto('http://127.0.0.1:5188/install?store=1&source=exhibition&campaign=fixture');await page.getByRole('link',{name:/Continue to WELLWITH store/}).waitFor();await fit('install');await page.waitForFunction(()=>document.querySelector('a.continue')?.getAttribute('href')?.includes('campaign=fixture'));assert.match(await page.getByRole('link',{name:/Continue to WELLWITH store/}).getAttribute('href'),/source=exhibition.*campaign=fixture/);
  console.log(width+'px: PIN, catalogue search, product, cart, synthetic checkout, all-channel history, profile, support, learn, quick reorder, health discovery, policy and install passed');
  await page.close();
 }

 // Mobile touch recovery after a failed save or lost response. Neither exit
 // assumes that an uncertain server request did or did not commit.
 for(const failure of ['before','after']){
  const page=await browser.newPage({viewport:{width:390,height:850},hasTouch:true,isMobile:true});
  page.setDefaultTimeout(20000);
  await page.addInitScript(mode=>{window.__calls=[];window.__preferenceSaveFailure=mode;},failure);
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const dialog=page.getByRole('dialog',{name:'Choose how we keep in touch'});await dialog.waitFor();
  if(failure==='after')await dialog.getByRole('checkbox',{name:/Invoices and order updates/}).check();
  await dialog.getByRole('button',{name:failure==='after'?'Save choices':'No thanks, turn off all',exact:true}).tap();
  await dialog.getByRole('alert').waitFor();
  const writes=await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length);
  assert.equal(writes,1);
  const choiceBefore=await page.evaluate(()=>window.__choice??null);
  await dialog.getByRole('button',{name:'Continue shopping for now'}).tap();
  await dialog.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length),writes);
  assert.deepEqual(await page.evaluate(()=>window.__choice??null),choiceBefore);
  await page.getByRole('button',{name:'Search for a product'}).click();
  await page.getByRole('textbox',{name:'Search products'}).fill('pulp sea');
  await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();
  await page.getByRole('button',{name:'Add to cart'}).click();
  await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>['createCustomerCheckoutOrder','verifyCustomerCheckoutPayment'].includes(c.name))),false);
  await page.getByRole('navigation',{name:'Mobile menu'}).getByRole('button',{name:'Account'}).click();
  const prefs=page.getByRole('region',{name:'Communication preferences'});await prefs.getByRole('checkbox',{name:/Invoices and order updates/}).waitFor();
  assert.equal(await prefs.getByRole('checkbox',{name:/Invoices and order updates/}).isChecked(),failure==='after');
  console.log('390px touch: '+failure+' preference save failure; local defer, checkout reachable, server preference unchanged by defer and profile authoritative');
  await page.close();
 }
}finally{await browser.close();await vite.close();}
