import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const fixture={
 customer:{name:'Fixture Shopper',mobile:'9999990000',shippingAddress:'Fixture address 12',city:'Mangaluru',state:'Karnataka',pincode:'575002'},
 products:[
  {id:'p1',sku:'PULP-01',name:'Sea Buckthorn Pulp',category:'Juice',description:'Fixture product description.',imageUrl:'',unit:'bottle',price:700,minimumOnlinePrice:650,retailPrice:800,mrp:900,isCustomerPrice:true,healthConcernTags:['general-nutrition']},
  {id:'p2',sku:'OIL-02',name:'Hair Oil',category:'Hair care',description:'Fixture oil.',imageUrl:'',unit:'bottle',price:350,minimumOnlinePrice:350,retailPrice:399}
 ],
 history:[{id:'hist1',invoiceNo:'EX-FIXTURE',date:'2026-12-22T12:00:00Z',total:700,status:'Completed',channel:'exhibition',purchaseLocation:'Fixture',items:[{name:'Sea Buckthorn Pulp',quantity:1,unitPrice:700,lineTotal:700,reorderProductId:'p1'}]}],
 orders:[{id:'ord1',invoiceNo:'ONL-FIXTURE',total:700,status:'delivered',paymentStatus:'paid',createdAt:'2026-12-22T13:00:00Z',items:[{productId:'p1',name:'Sea Buckthorn Pulp',quantity:1,unitPrice:700,lineTotal:700}]}],
 recentlyPurchasedProductIds:['p1']
};
// Synthetic 37-product catalogue, including long names/prices and an active quantity offer.
const fixtureImage='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="180" height="240"><rect width="180" height="240" rx="18" fill="#e4efdf"/><rect x="54" y="32" width="72" height="176" rx="14" fill="#6e957b"/><rect x="62" y="90" width="56" height="72" rx="5" fill="#fff"/></svg>');
fixture.products[0].imageUrl=fixtureImage;
fixture.products.push(
 {id:'density-offer',sku:'DENSITY-OFFER',name:'Synthetic quantity offer bottle',category:'Fixture offers',description:'Synthetic quantity offer description.',imageUrl:fixtureImage,unit:'bottle',price:1000,minimumOnlinePrice:700,retailPrice:1200,mrp:1200,isCustomerPrice:true,quantityOffer:{productId:'density-offer',active:true,tiers:[{minQuantity:2,unitPricePaise:90000}],startsAt:'',endsAt:'',version:1}},
 {id:'density-rec',sku:'DENSITY-REC',name:'Synthetic recommendation product',category:'Fixture offers',description:'Synthetic recommendation description.',imageUrl:fixtureImage,unit:'pack',price:500,minimumOnlinePrice:450,retailPrice:650,mrp:650},
 ...Array.from({length:33},(_,i)=>({id:'density-'+i,sku:'DENSITY-'+i,name:'Synthetic catalogue product '+(i+1)+(i===32?' with a particularly long catalogue name that must be readable':''),category:['Fixture care','Fixture nutrition','Fixture wellness','Fixture category with a longer name'][i%4],description:i===32?'':'Synthetic catalogue item description.',imageUrl:i%2===0?fixtureImage:'',unit:'pack',price:i===32?999999.99:250+i,minimumOnlinePrice:i===32?999999.99:200,retailPrice:i===32?999999.99:300+i}))
);
assert.equal(fixture.products.length,37);
// Additional optional synthetic orders and support tickets; the existing
// catalogue, checkout and reorder fixtures are not widened.
const orderStatusFixture={
 orders:[
  {id:'progress',invoiceNo:'ONL-2026-27-LONG-FIXTURE-00001',total:1234567.89,status:'paid_pending_stock_check',paymentStatus:'paid',createdAt:'2026-12-22T14:00:00Z',items:[{productId:'p1',name:'Synthetic long product description for invoice detail',quantity:1,unitPrice:1234567.89,lineTotal:1234567.89}]},
  {id:'intransit',invoiceNo:'ONL-TRACKING-FIXTURE',total:700,status:'in_transit',paymentStatus:'paid',courier:'Fixture courier',trackingNumber:'TRACK-LONG-123456789012345678901234567890',createdAt:'2026-12-23T13:00:00Z',items:[{productId:'p1',name:'Sea Buckthorn Pulp',quantity:1,unitPrice:700,lineTotal:700}]},
  {id:'cancelled',invoiceNo:'ONL-CANCELLED-FIXTURE',total:350,status:'cancelled',paymentStatus:'refunded',createdAt:'2026-12-22T12:00:00Z',items:[{productId:'p2',name:'Hair Oil',quantity:1,unitPrice:350,lineTotal:350}]},...fixture.orders
 ],
 history:[...fixture.history,{id:'legacy',invoiceNo:'INV-HISTORICAL-LONG-FIXTURE-NO-ITEMS',date:'2026-11-20T12:00:00Z',total:450,status:'completed',channel:'store',purchaseLocation:'Fixture Store',items:[]}]
};
const supportFixture=[
 {id:'ticket1',ticketNumber:'WW-FIXTURE-OPEN-12345678',category:'Order & delivery',subject:'Synthetic open ticket with a long subject for the responsive layout',status:'waiting_customer',createdAt:'2026-12-22T13:00:00Z',updatedAt:'2026-12-23T13:00:00Z',messages:[{id:'msg1',authorType:'customer',authorName:'Fixture',message:'Synthetic delivery question',createdAt:'2026-12-22T13:00:00Z'},{id:'msg2',authorType:'staff',authorName:'Support',message:'Synthetic support response',createdAt:'2026-12-23T13:00:00Z'}]},
 {id:'ticket2',ticketNumber:'WW-FIXTURE-CLOSED',category:'Product enquiry',subject:'Synthetic closed ticket',status:'closed',createdAt:'2026-12-22T13:00:00Z',updatedAt:'2026-12-22T13:00:00Z',messages:[]}
];
const vite=await createServer({configFile:false,cacheDir:'.fixture-store-responsive-vite-cache',mode:'store',server:{host:'127.0.0.1',port:5188,strictPort:true},optimizeDeps:{exclude:['firebase/auth','firebase/functions']},plugins:[{
 name:'store-responsive-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/auth'||id==='firebase/functions')return '\0fixture:'+id;},
 load(id){
  if(id==='\0fixture:firebase/auth')return `export function onAuthStateChanged(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}export async function signInWithCustomToken(auth){auth.currentUser={uid:'fixture'};}export async function signOut(auth){auth.currentUser=null;}`;
  if(id==='\0fixture:firebase/functions')return `const fixture=${JSON.stringify(fixture)},orderStatusFixture=${JSON.stringify(orderStatusFixture)},supportFixture=${JSON.stringify(supportFixture)};export const httpsCallable=(_,name)=>async(args)=>{window.__calls.push({name,args});if(name==='checkCustomerStoreMobile')return {data:{registered:window.__fixtureAccountMode!=='new',pinConfigured:!['new','create'].includes(window.__fixtureAccountMode)}};if(['customerStoreLogin','createCustomerStorePin','registerCustomerStoreAccount'].includes(name)){if(window.__registrationFailure&&name!=='customerStoreLogin')throw new Error('Fixture account creation failed');return {data:{customToken:'fixture',mustChangePin:false}};}if(name==='getCustomerStoreData')return {data:window.__fixtureBlankAddress?{...fixture,customer:{...fixture.customer,shippingAddress:'',city:'',state:'',pincode:''}}:window.__fixtureOrderStatus?{...fixture,...orderStatusFixture}:window.__homeRailFixture?{...fixture,recentlyPurchasedProductIds:['p1','p2','density-offer','density-32']}:fixture};if(name==='manageCustomerStoreCommunicationPreferences'){const empty={appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false};if(args.action==='save'){if(window.__preferenceSaveFailure==='before')throw new Error('Fixture connection interrupted');window.__choice={version:1,revision:(window.__choice?.revision??0)+1,recorded:true,choices:args.choices,whatsappVerification:'separate_verification_required'};if(window.__preferenceSaveFailure==='after')throw new Error('Fixture response lost');}return {data:window.__choice??{version:1,revision:0,recorded:false,choices:empty,whatsappVerification:'separate_verification_required'}};}if(name==='manageCustomerStoreOrderServiceEnrollment'){if(args.action==='status'){if(window.__enrollmentStatus==='error')throw Error('Fixture status unavailable');return {data:{state:window.__enrollmentStatus??(window.__enrollmentGranted?'granted':'not_granted')}};}if(args.action==='issue'&&args.confirmed===true&&window.__choice?.choices?.whatsappService===true)return {data:{state:'challenge_issued',permissionText:'Yes, send my WELLWITH order confirmations, packing, dispatch and delivery updates on WhatsApp. Code: abcdefghijklmnopqrstuv',contactMobile:'919999990000',expiresAtMs:Date.now()+300000}};throw Error('Exact explicit order-service preference required');}if(name==='getCustomerStoreRecommendation')return {data:{recommendation:args.triggerProductId==='density-rec'?{campaignId:'fixture-combo',type:'cross_sell',headline:'Fixture combo',message:'Synthetic cross-sell fixture',ctaLabel:'Add fixture combo',triggerProductId:'density-rec',recommendedProductId:'p2'}:null}};if(window.__fixtureSupport&&name==='getCustomerSupportTickets'){window.__fixtureTickets??=structuredClone(supportFixture);return {data:{tickets:window.__fixtureTickets}};}if(window.__fixtureSupport&&name==='createCustomerSupportTicket'){const ticket={id:'created',ticketNumber:'WW-FIXTURE-CREATED',category:args.category,subject:args.subject,status:'open',createdAt:'2026-12-24T13:00:00Z',updatedAt:'2026-12-24T13:00:00Z',messages:[{id:'created-msg',authorType:'customer',message:args.message,createdAt:'2026-12-24T13:00:00Z'}]};window.__fixtureTickets.push(ticket);return {data:{ticket}};}if(window.__fixtureSupport&&name==='replyCustomerSupportTicket'){window.__fixtureTickets.find(t=>t.id===args.ticketId).messages.push({id:'reply-msg',authorType:'customer',message:args.message,createdAt:'2026-12-24T13:00:00Z'});return {data:{}};}if(name==='createCustomerCheckoutOrder'&&args.action==='orderContactCapabilities')return {data:window.__contactCapabilityUnavailable?{}:{orderContactSchema:1}};if(name==='createCustomerCheckoutOrder')return {data:{internalOrderId:'fixture',razorpayOrderId:'order_fixture',amount:70000,currency:'INR',keyId:'fixture',customerName:'Fixture Shopper',customerMobile:'9999990000'}};return {data:{tickets:[]}};};`;
 },
 transform(_,id){
  if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import App from './app/App.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(App,{target:document.getElementById('app')});`;
  if(id.endsWith('/src/app/AppShell.svelte'))return `<p>Staff fixture not used</p>`;
  if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:new URLSearchParams(location.search).has('signedin')?{uid:'fixture'}:null};export const functions={};`;
  if(id.endsWith('/modules/customerStore/customerPush.ts'))return `export async function sendStorePushTest(){window.__calls.push({name:'fixturePushTest'});}export async function reconcileStorePushBinding(){}export async function disableStorePush(){window.__device={enabled:false,marketing:false,bindingId:''};}export async function storePushSupported(){return true}export async function readStorePush(){return window.__device??{enabled:false,marketing:false,bindingId:''}}export async function requestStorePushPermission(){if(window.__denyPush==='unsupported')return false;if(window.__nativePermission==='granted')return true;window.__calls.push({name:'fixturePushPermission',args:{gesture:navigator.userActivation.isActive}});if(window.__pendingNativePermission)return new Promise(resolve=>window.__resolveNativePermission=resolve);return !window.__denyPush;}export async function registerAllowedStorePush(marketing,uid){if(uid!=='fixture'||!window.__choice?.recorded||!window.__choice.choices.appOrder||(marketing&&!window.__choice.choices.appOffers))throw new Error('Unverified account permission');window.__calls.push({name:'fixturePushRegister',args:{marketing}});return window.__device={enabled:true,marketing,bindingId:'fixture'}}export async function enableStorePush(marketing){if(!await requestStorePushPermission())throw new Error('Fixture denied');return registerAllowedStorePush(marketing,'fixture')}`;
 }
},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,500,768,1024,1440]){
  const page=await browser.newPage({viewport:{width,height:width===500?846:850}});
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
  const preferences=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await preferences.waitFor();assert.equal(await preferences.getByRole('checkbox').count(),1);assert.equal(await preferences.getByRole('checkbox',{name:/Yes, I agree to receive WELLWITH offers and updates/}).isChecked(),false);await fit('first-login communication choices');assert.equal(await page.getByRole('dialog',{name:'Choose how we keep in touch'}).count(),0);const popup=await preferences.evaluate(e=>{const r=e.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,vw:innerWidth,vh:innerHeight,modal:e.matches(':modal')}});assert.ok(popup.modal&&Math.abs(popup.x+popup.w/2-popup.vw/2)<=3&&Math.abs(popup.y+popup.h/2-popup.vh/2)<=3&&popup.x>=0&&popup.y>=0&&popup.x+popup.w<=popup.vw+1&&popup.y+popup.h<=popup.vh+1,'centered popup: '+JSON.stringify(popup));console.log('COMMUNICATION_POPUP',JSON.stringify(popup));if(width===390&&process.env.CONSENT_POPUP_SCREENSHOT)await page.screenshot({path:process.env.CONSENT_POPUP_SCREENSHOT});assert.ok(await preferences.getByRole('button',{name:'Close and continue shopping'}).evaluate(e=>document.activeElement===e));assert.equal(await preferences.getByRole('link',{name:'Terms',exact:true}).count(),1);assert.equal(await preferences.getByRole('link',{name:'Privacy Policy',exact:true}).count(),1);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);
  await preferences.getByRole('button',{name:'No thanks',exact:true}).click();await preferences.waitFor({state:'detached'});assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false});assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||c.name==='fixturePushRegister')),false);
  const earlyNav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'});await earlyNav.getByRole('button',{name:/Cart/}).click();await page.getByRole('heading',{name:'Your cart is empty'}).waitFor();await fit('compact empty cart');if(width<=760)assert.ok(await page.locator('.cart-empty-editorial').evaluate(e=>e.getBoundingClientRect().height<=280),'empty cart too tall');await earlyNav.getByRole('button',{name:'Home'}).click();
  await page.getByRole('button',{name:'Search for a product'}).click();
  const shop=page.locator('.catalog'),category=page.getByRole('combobox',{name:'Filter by category'}),sort=page.getByRole('combobox',{name:'Sort products'});
  await shop.locator('.product-card').first().waitFor();assert.equal(await shop.locator('.product-card').count(),37);
  const beforeDataCalls=await page.evaluate(()=>window.__calls.filter(c=>c.name==='getCustomerStoreData').length);
  const purchaseGeometry=await page.evaluate(()=>{window.scrollTo(0,0);const box=q=>{const r=document.querySelector(q)?.getBoundingClientRect();return r?{top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(r.height)}:null;};const nav=document.querySelector('.mobile-nav'),cutoff=nav&&nav.getClientRects().length?nav.getBoundingClientRect().top:innerHeight;return{width:innerWidth,scrollHeight:document.documentElement.scrollHeight,cutoff:Math.round(cutoff),firstCard:box('.catalog .product-card'),firstPrice:box('.catalog .product-price-row'),firstAction:box('.catalog .quick-add'),visibleCards:[...document.querySelectorAll('.catalog .product-card')].filter(e=>e.getBoundingClientRect().bottom<=cutoff).length};});
  assert.ok(purchaseGeometry.firstAction.bottom<=purchaseGeometry.cutoff,'first Add CTA must be visible before bottom navigation at '+width);
  if(width===500)assert.ok(purchaseGeometry.visibleCards>=2&&purchaseGeometry.scrollHeight<6500,'37-product catalogue must fit a denser list: '+JSON.stringify(purchaseGeometry));
  for(const control of [page.getByRole('textbox',{name:'Search products'}),category,sort,shop.locator('.product-title-link').first(),shop.locator('.quick-add').first()]){const box=await control.boundingBox();assert.ok(box&&box.width>=44&&box.height>=44,'catalogue control loses 44px touch target');}
  await category.focus();await category.selectOption('Fixture offers');assert.equal(await shop.locator('.product-card').count(),2);
  await sort.selectOption('price-low');assert.match(await shop.locator('.product-title-link').first().innerText(),/recommendation/);
  await sort.selectOption('price-high');assert.match(await shop.locator('.product-title-link').first().innerText(),/quantity offer/);
  await category.selectOption('All');await sort.selectOption('popular');assert.equal(await shop.locator('.product-card').count(),37);
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='getCustomerStoreData').length),beforeDataCalls,'search/filter/sort must not fetch another catalogue');

  await page.getByRole('textbox',{name:'Search products'}).fill('hair oil');await page.getByRole('button',{name:'Hair Oil',exact:true}).waitFor();assert.equal(await page.locator('.product-price-row del').count(),0,'unknown MRP must not use retail price');
  await page.getByRole('textbox',{name:'Search products'}).fill('pulp sea');
  await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Hair Oil',exact:true}).count(),0);
  assert.match(await page.locator('.product-price-row del').innerText(),/MRP.*900/);await fit('catalogue');await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();await fit('product');assert.match(await page.locator('.product-detail-price del').innerText(),/MRP.*900/);
  const detailGeometry=await page.evaluate(()=>{window.scrollTo(0,0);const box=q=>{const r=document.querySelector(q)?.getBoundingClientRect();return r?{top:Math.round(r.top),bottom:Math.round(r.bottom),height:Math.round(r.height)}:null;};const nav=document.querySelector('.mobile-nav'),cutoff=nav&&nav.getClientRects().length?nav.getBoundingClientRect().top:innerHeight;return{image:box('.product-detail-image'),price:box('.product-detail-price'),action:box('.product-detail-actions'),cutoff:Math.round(cutoff)};});
  console.log('STOREFRONT_CANDIDATE',JSON.stringify({...purchaseGeometry,detail:detailGeometry}));
  assert.ok(detailGeometry.price.bottom<=detailGeometry.cutoff&&detailGeometry.action.bottom<=detailGeometry.cutoff,'first price and Add must be visible without scrolling at '+width);
  await page.locator('.product-detail-image img').evaluate(img=>img.decode());
  assert.ok(await page.locator('.product-detail-image img').evaluate(img=>{const a=img.getBoundingClientRect(),b=img.parentElement.getBoundingClientRect();return img.naturalWidth>0&&getComputedStyle(img).objectFit==='contain'&&a.top>=b.top-1&&a.left>=b.left-1&&a.bottom<=b.bottom+1&&a.right<=b.right+1;}),'product photo must be fully contained in its frame');
  assert.equal(await page.locator('.product-detail-description').innerText(),'Fixture product description.');
  assert.match(await page.locator('.product-detail-price').innerText(),/Your price/);assert.match(await page.locator('.product-detail-price').innerText(),/700/);
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='getCustomerStoreData').length),beforeDataCalls,'product detail must not fetch another catalogue');

  await page.getByRole('button',{name:'Add to cart'}).click();
  await page.getByRole('button',{name:/View cart/}).click();
  await page.getByRole('heading',{name:'Order summary'}).waitFor();await fit('checkout');
  assert.match(await page.locator('.payable').innerText(),/700/);
  const orderWa=page.getByRole('region',{name:'Checkout terms and order updates'});const serviceChoice=orderWa.getByRole('checkbox',{name:/I accept the Terms and Privacy Policy/});await serviceChoice.waitFor();assert.equal(await serviceChoice.isChecked(),false);assert.equal(await orderWa.getByRole('checkbox').count(),1);const pay700=page.getByRole('button',{name:/Pay ₹700/});assert.equal(await pay700.isEnabled(),false,'Required terms tick gates payment');
  await page.evaluate(w=>{
   if(w===320)window.__denyPush=true;if(w===1024){window.__nativePermission='granted';window.__device={enabled:true,marketing:false,bindingId:'previous-fixture'};}if(w===1440)window.__denyPush='unsupported';
   if(w===390||w===500){Object.defineProperty(navigator,'userAgent',{configurable:true,value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'});Object.defineProperty(navigator,'standalone',{configurable:true,value:w===390});}
   window.__enrollmentStatus=w===390?'granted':w===500?'withdrawn_review_required':w===768?'error':'not_granted';
  },width);
  const beforeChoice=await page.evaluate(()=>({calls:window.__calls.length,choices:window.__choice.choices}));
  await serviceChoice.check();assert.equal(await pay700.isEnabled(),true,'Payment is available after tick even if device alerts are denied or unavailable');
  await page.waitForFunction(()=>window.__choice?.choices.appOrder===true&&window.__choice?.choices.whatsappService===true);
  await orderWa.getByText(width===390?/WhatsApp order updates verified/:width===500?/WhatsApp tracking is paused or needs review/:width===768?/WhatsApp tracking is not confirmed/:/WhatsApp notices requested/).waitFor();
  const selected=await page.evaluate(n=>({choices:window.__choice.choices,calls:window.__calls.slice(n)}),beforeChoice.calls);
  assert.deepEqual(selected.choices,{...beforeChoice.choices,appOrder:true,whatsappService:true});
  const native=selected.calls.find(c=>c.name==='fixturePushPermission'),saved=selected.calls.findIndex(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save');
  if(width===500){assert.equal(native,undefined,'Regular iPhone browser must not show native push prompt');await orderWa.getByText(/add WELLWITH to your Home Screen/).waitFor();}
  else if(width===1024||width===1440){assert.equal(native,undefined,'Already granted or unsupported device does not prompt again');}
  else{assert.ok(native?.args.gesture,'Native push is requested in original checkbox gesture');assert.ok(selected.calls.indexOf(native)<saved,'Native prompt precedes account save');}
  if(width===320||width===1440){await orderWa.getByText(/Device notifications are not enabled/).waitFor();assert.equal(selected.calls.some(c=>c.name==='fixturePushRegister'),false);}
  else if(width!==500){await orderWa.getByText(/App alerts enabled on this device/).waitFor();const registrations=await page.evaluate(n=>window.__calls.slice(n).filter(c=>c.name==='fixturePushRegister'),beforeChoice.calls);assert.equal(registrations.length,width===1024?0:1,'Existing device binding must stay unchanged');if(registrations.length)assert.equal(registrations[0].args.marketing,false,'Checkout never adds device marketing');}
  assert.equal(await orderWa.getByRole('button',{name:/Verify|Check verification/}).count(),0);assert.equal(await orderWa.getByRole('link',{name:/Open WhatsApp/}).count(),0);
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreOrderServiceEnrollment'&&c.args.action==='issue').length),0,'Checkout must never issue challenge or fabricate a grant');
  await page.getByRole('button',{name:/Pay ₹700/}).click();
  await page.waitForFunction(()=>window.__opened===true);
  const checkout=await page.evaluate(()=>window.__calls.find(c=>c.name==='createCustomerCheckoutOrder'&&!c.args.action)?.args);
  assert.equal(checkout.expectedAmountPaise,70000);assert.deepEqual(checkout.items,[{productId:'p1',quantity:1}]);assert.deepEqual(checkout.orderContact,{schema:1,callingMobile:'9999990000',whatsappMobile:'9999990000',accepted:true});
  assert.deepEqual([checkout.deliveryName,checkout.addressLine,checkout.city,checkout.state,checkout.pincode],['Fixture Shopper','Fixture address 12','Mangaluru','Karnataka','575002']);
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='verifyCustomerCheckoutPayment')),false);
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'});
  await nav.getByRole('button',{name:/Orders/}).click();await page.getByText('EX-FIXTURE').waitFor();await fit('orders');if(width<=760)assert.ok(await page.locator('.customer-order-premium').first().evaluate(e=>e.getBoundingClientRect().top<460),'orders first card too far down');
  await page.getByRole('button',{name:/View invoice/}).last().click();await page.getByText('Purchased items',{exact:true}).last().waitFor();
  await page.locator('.customer-order-premium').first().getByRole('button',{name:/Buy again/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/1,400/);await fit('quick reorder');if(width===390){const repeat=page.getByRole('region',{name:'Checkout terms and order updates'}),repeatTick=repeat.getByRole('checkbox');assert.equal(await repeatTick.isChecked(),false,'Fresh checkout requires a fresh terms tick');await repeatTick.check();await repeat.getByText(/WhatsApp order updates verified/).waitFor();assert.equal(await repeat.getByRole('button',{name:/Verify|Check verification/}).count(),0);assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreOrderServiceEnrollment'&&c.args.action==='issue').length),0,'Verified grant reused without challenge');}
  await nav.getByRole('button',{name:/Orders/}).click();await page.locator('.history-order-premium').getByRole('button',{name:/Buy again/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/2,100/);await fit('historical reorder');
  await page.evaluate(()=>window.__denyPush=false);await nav.getByRole('button',{name:'Account'}).click();await page.getByRole('heading',{name:'My profile'}).waitFor();await fit('profile');
  const profilePrefs=page.getByRole('region',{name:'Communication preferences'});await profilePrefs.waitFor();assert.ok(await profilePrefs.evaluate(e=>{const a=document.querySelector('.profile-card'),b=document.querySelector('.address-profile-card');return !!a&&!!b&&!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING)&&!!(b.compareDocumentPosition(e)&Node.DOCUMENT_POSITION_FOLLOWING)&&e.getBoundingClientRect().top>=b.getBoundingClientRect().bottom;}),'profile and address must precede preferences');await profilePrefs.getByRole('button',{name:'Manage individual preferences'}).click();await profilePrefs.getByRole('checkbox',{name:/Invoices and order updates/}).check();await profilePrefs.getByRole('checkbox',{name:/Order and support alerts/}).check();await profilePrefs.getByRole('button',{name:'Save preferences'}).click();await profilePrefs.getByText('Your communication choices have been saved.').waitFor();assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:true,appOffers:false,whatsappService:true,whatsappOffers:false});assert.equal(await page.evaluate(()=>window.__choice.whatsappVerification),'separate_verification_required');assert.equal(await profilePrefs.getByRole('button',{name:/Verify WhatsApp number|Check verification/}).count(),0,'No Account verification action is exposed');
  const other=width<=760?page.getByRole('navigation',{name:'More store options'}):nav;
  await other.getByRole('button',{name:'Support'}).click();await page.getByRole('heading',{name:'My support tickets'}).waitFor();await fit('support');
  await other.getByRole('button',{name:'Learn'}).click();await page.getByRole('heading',{name:'Knowledge library'}).waitFor();await fit('learn');
  await other.getByRole('button',{name:width<=760?'Shop by concern':'Shop by health concern'}).click();const topics=page.locator('.health-concern-grid button');await topics.first().waitFor();assert.equal(await topics.count(),6);const geometry=await topics.evaluateAll(bs=>bs.map(b=>{const r=b.getBoundingClientRect(),a=b.querySelector('strong').getBoundingClientRect(),c=b.querySelector('span').getBoundingClientRect();return {width:r.width,headBottom:a.bottom,actionTop:c.top,inside:c.right<=r.right+1}}));assert.ok(geometry.every(g=>Math.abs(g.width-geometry[0].width)<2&&g.actionTop>=g.headBottom&&g.inside),'topics must be even with separate text');await page.getByRole('button',{name:/Diabetes/}).click();await page.getByText(/No products have been approved/).waitFor();await page.getByRole('button',{name:/Change topic/}).click();await page.getByRole('button',{name:/General nutrition/}).click();await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).waitFor();assert.equal(await topics.count(),0);if(width<=760){const top=await page.locator('.health-discovery-page .product-grid').evaluate(e=>e.getBoundingClientRect().top);assert.ok(top<430,'matching products too far down at '+width+'px: '+top);}await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();await fit('health product');await page.getByRole('button',{name:/Back to topics/}).click();await page.getByRole('heading',{name:'Shop by health concern'}).waitFor();await fit('health discovery');
  await page.goto('http://127.0.0.1:5188/?store=1&policy=privacy');await page.getByRole('heading',{name:'Privacy Policy',exact:true}).waitFor();assert.match(await page.locator('.effective-date').innerText(),/26 December 2026/);await fit('privacy');
  await page.getByRole('navigation',{name:'Policies'}).getByRole('link',{name:'Shipping & Delivery'}).click();await page.locator('.policy-document h2').waitFor();assert.match(await page.locator('.policy-document h2').innerText(),/Shipping/);await fit('shipping policy');
  await page.goto('http://127.0.0.1:5188/install?store=1&source=exhibition&campaign=fixture');await page.getByRole('link',{name:/Continue to WELLWITH store/}).waitFor();await fit('install');await page.waitForFunction(()=>document.querySelector('a.continue')?.getAttribute('href')?.includes('campaign=fixture'));assert.match(await page.getByRole('link',{name:/Continue to WELLWITH store/}).getAttribute('href'),/source=exhibition.*campaign=fixture/);
  console.log(width+'px: PIN, catalogue search, product, cart, synthetic checkout, all-channel history, profile, support, learn, quick reorder, health discovery, policy and install passed');
  await page.close();
 }


 // Every order filter, seven-stage timeline, unusual amounts and references,
 // invoice detail deep link and ticket interactions use only synthetic data.
 for(const width of [320,390,500,768,1280,1440]){
  const page=await browser.newPage({viewport:{width,height:850}});page.setDefaultTimeout(20000);
  await page.addInitScript(()=>{window.__calls=[];window.__fixtureOrderStatus=true;window.__fixtureSupport=true;window.__choice={version:1,revision:1,recorded:true,choices:{appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false},whatsappVerification:'separate_verification_required'};});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'}),other=width<=760?page.getByRole('navigation',{name:'More store options'}):nav;
  const fit=async(name)=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),name+' overflow at '+width);
  const touch=async(c)=>{const b=await c.boundingBox();assert.ok(b&&b.width>=44&&b.height>=44,'control loses accessible touch target');};
  await nav.getByRole('button',{name:/Orders/}).click();const orders=page.locator('.customer-order-premium'),filter=page.getByRole('combobox',{name:'Filter purchases'});await orders.first().waitFor();
  await fit('order register');await touch(filter);await touch(page.getByRole('button',{name:/Refresh/}));
  assert.equal(await orders.count(),6);assert.deepEqual(await page.locator('.orders-overview strong').allTextContents(),['6','2','2']);
  const progress=page.locator('#store-order-progress');assert.match(await progress.innerText(),/Payment received · Stock check pending/);assert.match(await progress.innerText(),/Payment: Paid/);assert.match(await progress.innerText(),/ONL-2026-27-LONG-FIXTURE-00001/);assert.match(await progress.innerText(),/12,34,567.89/);
  const stage=progress.locator('.premium-progress-step');assert.equal(await stage.count(),7);assert.equal(await progress.locator('[aria-current="step"]').count(),1);assert.equal(await progress.locator('[aria-current="step"] small').innerText(),'Payment received');
  assert.ok(await progress.locator('.premium-order-reference>strong').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'long order number clipped');
  const orderGeometry=await page.evaluate(()=>{window.scrollTo(0,0);const r=document.querySelector('.customer-order-premium').getBoundingClientRect();const a=document.querySelector('.premium-order-actions').getBoundingClientRect();return{top:Math.round(r.top),height:Math.round(r.height),actionBottom:Math.round(a.bottom)};});console.log('ORDER_DENSITY',JSON.stringify({width,...orderGeometry}));
  for(const [value,n] of [['processing',1],['dispatched',1],['delivered',1],['history',2],['all',6]]){await filter.selectOption(value);assert.equal(await orders.count(),n);await fit('order filter '+value);}
  await filter.selectOption('dispatched');const tracking=page.locator('#store-order-intransit');assert.match(await tracking.innerText(),/Fixture courier/);assert.match(await tracking.innerText(),/TRACK-LONG-123456789012345678901234567890/);assert.equal(await tracking.locator('[aria-current="step"] small').innerText(),'In transit');
  await touch(tracking.getByRole('button',{name:/View invoice/}));await tracking.getByRole('button',{name:/View invoice/}).click();assert.match(await tracking.locator('.invoice-total').innerText(),/700/);await fit('expanded invoice');
  await filter.selectOption('history');const unknown=orders.filter({hasText:'INV-HISTORICAL-LONG-FIXTURE-NO-ITEMS'});assert.equal(await unknown.getByRole('button',{name:/Buy again/}).count(),0);await unknown.getByRole('button',{name:/View invoice/}).click();await unknown.getByText('Product details are not available for this historical invoice.').waitFor();
  await filter.selectOption('all');const canceled=page.locator('#store-order-cancelled');assert.match(await canceled.innerText(),/Cancelled/);assert.match(await canceled.innerText(),/Payment: Refunded/);assert.equal(await canceled.locator('.premium-progress-step').count(),0);await canceled.getByText(/Please contact WELLWITH/).waitFor();
  await page.getByRole('button',{name:/Refresh/}).click();await orders.first().waitFor();assert.equal(await orders.count(),6);
  // Push order deep link still selects and opens the exact existing invoice.
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1&storeView=orders&recordId=intransit');await page.locator('#store-order-intransit .invoice-details').waitFor();
  await fit('order deep link');
  await other.getByRole('button',{name:'Support'}).click();const list=page.locator('.ticket-list'),form=page.locator('.new-ticket');await list.getByText('WW-FIXTURE-OPEN-12345678').waitFor();await fit('support tickets');
  assert.ok(await page.evaluate(()=>!!(document.querySelector('.ticket-list').compareDocumentPosition(document.querySelector('.new-ticket'))&Node.DOCUMENT_POSITION_FOLLOWING)),'existing tickets must precede create form in keyboard and visual order');
  const supportGeometry=await list.evaluate(e=>{window.scrollTo(0,0);const r=e.getBoundingClientRect();return{top:Math.round(r.top),height:Math.round(r.height)};});console.log('SUPPORT_DENSITY',JSON.stringify({width,...supportGeometry}));
  const open=list.getByRole('button',{name:/WW-FIXTURE-OPEN/});await touch(open);await open.click();await page.getByText('Synthetic support response').waitFor();assert.equal(await open.getAttribute('aria-pressed'),'true');
  assert.ok(await page.evaluate(()=>!!(document.querySelector('.conversation').compareDocumentPosition(document.querySelector('.new-ticket'))&Node.DOCUMENT_POSITION_FOLLOWING)));
  await page.getByRole('textbox',{name:'Write a reply'}).fill('  Synthetic reply message  ');await touch(page.getByRole('button',{name:'Send reply'}));await page.getByRole('button',{name:'Send reply'}).click();await page.getByText('Your reply has been sent.').waitFor();assert.deepEqual(await page.evaluate(()=>window.__calls.find(c=>c.name==='replyCustomerSupportTicket').args),{ticketId:'ticket1',message:'Synthetic reply message'});
  await list.getByRole('button',{name:/WW-FIXTURE-CLOSED/}).click();await page.getByText(/This ticket has been marked closed/).waitFor();assert.equal(await page.getByRole('button',{name:'Send reply'}).count(),0);
  await form.getByRole('button',{name:'Submit ticket'}).click();await page.getByRole('alert').filter({hasText:/Enter a subject/}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerSupportTicket').length),0);
  await form.getByRole('combobox').selectOption('Payment & refund');await form.getByRole('textbox',{name:'Subject'}).fill('  Synthetic new ticket  ');await form.getByRole('textbox',{name:'Message'}).fill('  Synthetic new ticket details  ');await touch(form.getByRole('button',{name:'Submit ticket'}));await form.getByRole('button',{name:'Submit ticket'}).click();await page.getByText('Your support ticket has been submitted.').waitFor();assert.deepEqual(await page.evaluate(()=>window.__calls.find(c=>c.name==='createCustomerSupportTicket').args),{category:'Payment & refund',subject:'Synthetic new ticket',message:'Synthetic new ticket details'});await page.locator('.conversation').getByRole('heading',{name:'Synthetic new ticket'}).waitFor();await fit('created ticket');
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1&storeView=tickets&recordId=ticket1');await page.locator('.conversation').getByText('Synthetic support response').waitFor();
  await other.getByRole('button',{name:'Learn'}).click();const articles=page.locator('.article-card');await articles.first().waitFor();assert.equal(await articles.count(),6);await fit('knowledge centre');
  const learnGeometry=await page.locator('.article-card').first().evaluate(e=>{window.scrollTo(0,0);const r=e.getBoundingClientRect();return{top:Math.round(r.top),height:Math.round(r.height)};});console.log('LEARN_DENSITY',JSON.stringify({width,...learnGeometry}));
  const ingredients=page.getByRole('button',{name:'Ingredients',exact:true});await touch(ingredients);await ingredients.click();assert.equal(await articles.count(),1);assert.equal(await ingredients.getAttribute('aria-pressed'),'true');
  const read=articles.first().getByRole('button',{name:/Read article/});await touch(read);await read.click();await articles.first().getByText(/This is general ingredient education/).waitFor();assert.equal(await articles.first().getByRole('button',{name:/Close article/}).getAttribute('aria-expanded'),'true');await articles.first().getByRole('button',{name:/Close article/}).click();
  await page.getByRole('button',{name:'All',exact:true}).click();await page.getByRole('textbox',{name:'Search the knowledge centre'}).fill('storage');assert.ok(await articles.count()<6&&await articles.count()>0);
  await page.getByRole('textbox',{name:'Search the knowledge centre'}).fill('no such fixture article');await page.getByText('No articles found').waitFor();await page.getByRole('button',{name:'Clear filters'}).click();assert.equal(await articles.count(),6);await page.getByText(/Content here is for general information only/).waitFor();await page.getByRole('button',{name:/Contact support/}).click();await page.getByRole('heading',{name:'My support tickets'}).waitFor();
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>['createCustomerCheckoutOrder','verifyCustomerCheckoutPayment'].includes(c.name))),false);
  console.log(width+'px: order filters, long reference/amount, tracking, refunds, complete timeline and deep links; ticket validation/create/reply/closed and article search/cautions passed');
  await page.close();
 }

 // Actual Shop/detail selection, long values, quantity tiers and recommendation acceptance.
 for(const width of [320,390,500,768,1280]){
  const page=await browser.newPage({viewport:{width,height:width===500?846:850}});
  page.setDefaultTimeout(20000);
  await page.addInitScript(()=>{window.__calls=[];});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const dialog=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await dialog.waitFor();await dialog.getByRole('button',{name:'No thanks',exact:true}).click();await dialog.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Search for a product'}).click();
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'}),search=page.getByRole('textbox',{name:'Search products'});
  await search.fill('particularly long catalogue name');const long=page.locator('.catalog .compact-product');await long.waitFor();
  const title=long.locator('.product-title-link');assert.match(await title.innerText(),/particularly long catalogue name that must be readable/);
  assert.ok(await title.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'long catalogue title must not be clipped');
  assert.ok(await long.locator('.product-price-row').evaluate(e=>e.scrollWidth<=e.clientWidth+1),'long INR price clipped');
  await title.click();await page.locator('.product-detail-information').waitFor();assert.equal(await page.locator('.product-detail-description').innerText(),'No product description is currently listed.');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'long detail overflow');
  await page.getByRole('button',{name:/Back to shop/}).click();await search.fill('synthetic quantity offer bottle');
  await page.getByRole('button',{name:'Synthetic quantity offer bottle',exact:true}).click();await page.getByRole('region',{name:'Quantity offers'}).waitFor();
  await page.getByRole('button',{name:'Add to cart'}).click();await page.getByRole('button',{name:'Increase quantity'}).click();
  assert.match(await page.locator('.product-detail-price').innerText(),/900/);await page.getByText('Quantity offer applied to your selected quantity.',{exact:true}).waitFor();
  for(const control of [page.getByRole('button',{name:'Increase quantity'}),page.getByRole('button',{name:'Decrease quantity'})]){const box=await control.boundingBox();assert.ok(box&&box.height>=44&&box.width>=44);}
  await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/1,800/);
  await nav.getByRole('button',{name:/\bShop$/}).click();await search.fill('synthetic quantity offer bottle');
  const qtyCard=page.locator('.catalog .compact-product');await qtyCard.getByRole('button',{name:'Decrease quantity'}).click();await qtyCard.getByRole('button',{name:'Decrease quantity'}).click();
  await search.fill('synthetic recommendation product');await page.locator('.catalog .quick-add').click();
  const rec=page.getByRole('dialog',{name:'Fixture combo'});await rec.waitFor();await rec.getByRole('button',{name:'Add fixture combo'}).click();await rec.waitFor({state:'detached'});
  await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/800/);
  assert.ok(await page.evaluate(()=>window.__calls.some(c=>c.name==='recordCustomerStoreRecommendationEvent'&&c.args.eventType==='accepted')));
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>['createCustomerCheckoutOrder','verifyCustomerCheckoutPayment'].includes(c.name))),false,'layout fixture must not create an order or payment');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'combo cart overflow');
  console.log(width+'px: long name/INR, truthful missing description, quantity tier, recommendation combo and no checkout mutation passed');
  await page.close();
 }
 // Saved, manual and blank address checkout: no sticky action overlay, and
 // exact pre-existing validation and gateway payload through the mock transport.
 for(const width of [320,390,500,768,1024,1440])for(const blank of [false,true]){
  const page=await browser.newPage({viewport:{width,height:width===500?846:850}});page.setDefaultTimeout(20000);
  await page.addInitScript(value=>{window.__calls=[];window.__fixtureBlankAddress=value;window.Razorpay=class{constructor(options){window.__checkout=options;}on(){}open(){window.__opened=true;}};},blank);
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const preferences=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await preferences.waitFor();await preferences.getByRole('button',{name:'No thanks',exact:true}).click();await preferences.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Search for a product'}).click();await page.getByRole('textbox',{name:'Search products'}).fill('pulp sea');
  await page.getByRole('button',{name:'Sea Buckthorn Pulp',exact:true}).click();await page.getByRole('button',{name:'Add to cart'}).click();await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();
  const delivery=page.getByRole('region',{name:'Delivery address'}),amounts=page.getByRole('region',{name:'Order amounts'}),pay=page.getByRole('button',{name:/Pay ₹700/});await delivery.waitFor();await amounts.waitFor();await pay.waitFor();
  const geometry=await page.evaluate(async()=>{const action=document.querySelector('.checkout-action'),aside=document.querySelector('.cart-summary-editorial'),address=document.querySelector('.checkout-delivery'),total=document.querySelector('.checkout-totals'),note=document.querySelector('.cart-fulfilment-note'),legal=document.querySelector('.cart-summary-editorial>p.checkout-legal-note');const nav=document.querySelector('.mobile-nav'),cutoff=nav&&nav.getClientRects().length?nav.getBoundingClientRect().top:innerHeight;const max=Math.max(0,document.documentElement.scrollHeight-innerHeight);const positions=[...Array.from({length:Math.ceil(max/80)+1},(_,i)=>Math.min(max,i*80)),max];let overlap=0;const selectors=['.cart-summary-editorial .cart-total','.cart-summary-editorial .cart-line','.saved-delivery-card','.checkout-fields label','.checkout-legal-note','.cart-fulfilment-note'];for(const y of positions){window.scrollTo(0,y);await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const a=action.getBoundingClientRect();for(const e of aside.querySelectorAll(selectors.join(','))){const b=e.getBoundingClientRect();const w=Math.min(a.right,b.right)-Math.max(a.left,b.left),h=Math.min(a.bottom,b.bottom,cutoff)-Math.max(a.top,b.top,0);if(w>1&&h>overlap)overlap=h;}}window.scrollTo(0,0);const before=(a,b)=>!!(a.compareDocumentPosition(b)&Node.DOCUMENT_POSITION_FOLLOWING);return{position:getComputedStyle(action).position,asideHeight:Math.round(aside.getBoundingClientRect().height),scrollHeight:document.documentElement.scrollHeight,maxOverlap:Math.round(overlap),addressBeforeTotal:before(address,total),totalBeforeAction:before(total,action),noteBeforeAction:before(note,action),legalBeforeAction:before(legal,action)};});
  console.log('CHECKOUT_CANDIDATE',JSON.stringify({width,blank,...geometry}));
  assert.equal(geometry.position,'static');assert.equal(geometry.maxOverlap,0,'Pay overlay at '+width);assert.ok(geometry.addressBeforeTotal&&geometry.totalBeforeAction&&geometry.noteBeforeAction&&geometry.legalBeforeAction);
  if(width===500)assert.ok(geometry.asideHeight<(blank?885:578),'checkout should be materially shorter at 500px');
  assert.match(await amounts.innerText(),/Subtotal/);assert.match(await amounts.innerText(),/Delivery charge/);assert.match(await amounts.innerText(),/Total payable/);assert.match(await amounts.innerText(),/700/);
  for(const label of ['Terms & Conditions','Shipping Policy','Returns & Refund Policy','Privacy Policy'])assert.equal(await page.locator('.cart-summary-editorial').getByRole('link',{name:label,exact:true}).count(),1);
  assert.match(await page.locator('.cart-fulfilment-note').innerText(),/Payment is collected now/);
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder').length),0);
  if(!blank){assert.match(await delivery.locator('.saved-delivery-card').innerText(),/Fixture address 12/);const edit=delivery.getByRole('button',{name:'Edit',exact:true});const box=await edit.boundingBox();assert.ok(box&&box.height>=44&&box.width>=44);await edit.click();}
  const recipient=delivery.getByLabel('Full name'),address=delivery.getByLabel('Complete address'),pin=delivery.getByLabel('PIN code'),city=delivery.getByLabel('City'),state=delivery.getByLabel('State');
  if(blank){assert.equal(await address.inputValue(),'');assert.equal(await pin.inputValue(),'');assert.equal(await city.inputValue(),'');assert.equal(await state.inputValue(),'');}
  for(const control of [recipient,address,pin,city,state,pay,page.locator('.cart-quantity button').first(),page.locator('.cart-remove').first()]){const box=await control.boundingBox();assert.ok(box&&box.height>=44&&box.width>=44,'checkout tap target at '+width);}
  const calling=delivery.getByLabel(/Calling mobile/),whatsapp=delivery.getByLabel(/WhatsApp tracking/),same=delivery.getByRole('checkbox',{name:'My WhatsApp number is the same'});
  assert.equal(await calling.inputValue(),'9999990000');assert.equal(await same.isChecked(),true);assert.equal(await whatsapp.count(),0,'Same-number users never see a second textbox');
  const checkoutTick=page.getByRole('region',{name:'Checkout terms and order updates'}).getByRole('checkbox');assert.equal(await checkoutTick.isChecked(),false);assert.equal(await pay.isEnabled(),false);
  const alternate=width===500,skip=width===390,follow=width===1024,recheck=width===768;
  if(alternate||skip||follow||recheck)await calling.fill('9000000011');
  if(alternate||skip||recheck){await same.uncheck();await whatsapp.waitFor();assert.equal(await whatsapp.inputValue(),'','Unchecked WhatsApp stays optional, not auto-filled');if(!skip)await whatsapp.fill('9000000022');}
  if(recheck){await same.check();assert.equal(await whatsapp.count(),0);await calling.fill('9000000033');}
  if(follow)assert.equal(await whatsapp.count(),0);
  await checkoutTick.check();assert.equal(await pay.isEnabled(),true);
  if(alternate||skip||follow||recheck){await page.getByRole('region',{name:'Checkout terms and order updates'}).getByText(skip?/No WhatsApp updates requested/:/WhatsApp notices requested/).waitFor();assert.equal(await page.evaluate(()=>window.__choice.choices.whatsappService),false,'Alternate/blank does not change registered consent');assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='manageCustomerStoreOrderServiceEnrollment')),false,'No enrollment check/issue for alternate or blank');}

  if(blank){
   await recipient.fill('');await pay.click();await page.getByRole('alert').filter({hasText:'Enter the recipient name.'}).waitFor();
   await recipient.fill('  Synthetic Recipient  ');await pay.click();await page.getByRole('alert').filter({hasText:'Enter a complete delivery address.'}).waitFor();
   await address.fill('  Synthetic Manual address 123  ');await pin.fill('12');await pay.click();await page.getByRole('alert').filter({hasText:'Enter a valid 6-digit PIN code'}).waitFor();
   assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder').length),0);assert.equal(await page.evaluate(()=>window.__opened??false),false);
  }
  await recipient.fill('  Synthetic Recipient  ');await address.fill('  Synthetic Manual address 123  ');await pin.fill('575003');await city.fill('  Mangaluru  ');await state.selectOption('Karnataka');
  await delivery.getByRole('button',{name:'Done',exact:true}).click();await delivery.locator('.saved-delivery-card').waitFor();
  if(width===500&&!blank){await page.evaluate(()=>window.__contactCapabilityUnavailable=true);await pay.click();await page.getByRole('alert').filter({hasText:'No payment was started'}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&!c.args.action).length),0);await page.evaluate(()=>window.__contactCapabilityUnavailable=false);}
  await pay.click();await page.waitForFunction(()=>window.__opened===true);
  const payloads=await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&!c.args.action).map(c=>c.args));assert.equal(payloads.length,1);
  assert.deepEqual(payloads[0],{items:[{productId:'p1',quantity:1}],comboSelection:null,expectedAmountPaise:70000,addressLine:'Synthetic Manual address 123',city:'Mangaluru',state:'Karnataka',pincode:'575003',deliveryName:'Synthetic Recipient',orderContact:{schema:1,callingMobile:recheck?'9000000033':alternate||skip||follow?'9000000011':'9999990000',whatsappMobile:skip?'':alternate?'9000000022':recheck?'9000000033':follow?'9000000011':'9999990000',accepted:true}});
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='verifyCustomerCheckoutPayment')),false);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'checkout overflow');
  console.log(width+'px '+(blank?'blank/manual':'saved/edit')+': no overlap, exact checkout validation and mock gateway payload');
  await page.close();
 }
 // A visible close/Escape is a local deferral, not a recorded refusal or grant.
 // Verify keyboard focus returns to a usable home control, shopping is reachable,
 // and the same-tab offer never reappears, even after a reload.
 for(const [i,width] of [320,390,500,768,1024,1440].entries()){
  const page=await browser.newPage({viewport:{width,height:i===0?500:850},reducedMotion:'reduce'});page.setDefaultTimeout(20000);
  await page.addInitScript(()=>{window.__calls=[];});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const popup=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await popup.waitFor();
  const close=popup.getByRole('button',{name:'Close and continue shopping'});
  const box=await close.boundingBox();assert.ok(box&&box.width>=44&&box.height>=44);
  assert.ok(await close.evaluate(e=>document.activeElement===e));const proceed=popup.getByRole('button',{name:'Continue',exact:true}),tickBox=popup.getByRole('checkbox');assert.equal(await proceed.isEnabled(),false);await tickBox.focus();await page.keyboard.press('Space');assert.equal(await proceed.isEnabled(),true);await page.keyboard.press('Space');assert.equal(await proceed.isEnabled(),false);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);
  if(i%2===0)await page.keyboard.press('Escape');else await close.click();await popup.waitFor({state:'detached'});
  assert.ok(await page.getByRole('button',{name:'Search for a product'}).evaluate(e=>document.activeElement===e));
  assert.equal(await page.evaluate(()=>window.__choice??null),null);
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'});
  await nav.getByRole('button',{name:/Cart/}).click();await page.getByRole('heading',{name:'Your cart is empty'}).waitFor();await nav.getByRole('button',{name:'Home'}).click();assert.equal(await popup.count(),0);
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||c.name==='fixturePushRegister'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);
  await page.reload();await page.getByText('Welcome, Fixture').waitFor();await page.waitForFunction(()=>window.__calls.some(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='read'));assert.equal(await popup.count(),0);
  console.log(width+'px optional popup dismiss: no consent write/device prompt, restored focus, cart accessible and same-tab reload deferred');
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
  const dialog=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await dialog.waitFor();
  if(failure==='after'){await dialog.getByRole('checkbox',{name:/Yes, I agree to receive WELLWITH offers and updates/}).tap();await dialog.getByRole('button',{name:'Continue',exact:true}).tap();}else await dialog.getByRole('button',{name:'No thanks',exact:true}).tap();
  await dialog.getByRole('alert').waitFor();
  const writes=await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length);
  assert.equal(writes,1);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushRegister')),false);
  const choiceBefore=await page.evaluate(()=>window.__choice??null);
  await dialog.getByRole('button',{name:'Skip for now'}).tap();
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
  const prefs=page.getByRole('region',{name:'Communication preferences'});await prefs.getByRole('checkbox',{name:/Yes, allow all communications/}).waitFor();
  if(failure==='after')await prefs.getByText('Saved',{exact:true}).waitFor();await prefs.getByRole('button',{name:'Manage individual preferences'}).click();assert.equal(await prefs.getByRole('checkbox',{name:/Order and support alerts/}).isChecked(),failure==='after');assert.equal(await prefs.getByRole('checkbox',{name:/^App offers & reminders/}).isChecked(),failure==='after');assert.equal(await prefs.getByRole('checkbox',{name:/WhatsApp offers & reminders/}).isChecked(),failure==='after');assert.equal(await prefs.getByRole('checkbox',{name:/Invoices and order updates/}).isChecked(),false);await page.getByRole('navigation',{name:'Mobile menu'}).getByRole('button',{name:'Home'}).click();assert.equal(await dialog.count(),0,'deferred offer must not repeat in same tab');
  console.log('390px touch: '+failure+' preference save failure; local defer, checkout reachable, server preference unchanged by defer and profile authoritative');
  await page.close();
 }

 // One voluntary tap saves only the three named choices; a device permission
 // denial does not block shopping and is not treated as successful registration.
 for(const denied of [false,true,'unsupported']){
  const page=await browser.newPage({viewport:{width:390,height:850},hasTouch:true,isMobile:true});await page.addInitScript(value=>{window.__calls=[];window.__denyPush=value;},denied);await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const dialog=page.getByRole('dialog',{name:'WELLWITH offers and updates'});await dialog.waitFor();const master=dialog.getByRole('checkbox',{name:/Yes, I agree to receive WELLWITH offers and updates/});assert.equal(await master.isChecked(),false);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);const proceed=dialog.getByRole('button',{name:'Continue',exact:true});assert.equal(await proceed.isEnabled(),false);await master.tap();assert.equal(await proceed.isEnabled(),true);await master.tap();assert.equal(await proceed.isEnabled(),false);await master.tap();assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushPermission'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);await proceed.tap();await dialog.waitFor({state:'detached'});await page.waitForFunction(()=>window.__choice?.recorded);
  assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:true,appOffers:true,whatsappService:false,whatsappOffers:true});assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length),1);
  await page.getByRole('navigation',{name:'Mobile menu'}).getByRole('button',{name:'Account'}).click();const prefs=page.getByRole('region',{name:'Communication preferences'});await prefs.getByText(denied?'Off':'On',{exact:true}).waitFor();
  assert.equal(await page.getByRole('region',{name:'Store notifications'}).count(),0);const calls=await page.evaluate(()=>window.__calls.map(c=>c.name));assert.equal(calls.filter(n=>n==='fixturePushRegister').length,denied?0:1);assert.equal(calls.filter(n=>n==='fixturePushPermission').length,denied==='unsupported'?0:1);if(denied!=='unsupported')assert.equal(await page.evaluate(()=>window.__calls.find(c=>c.name==='fixturePushPermission')?.args.gesture),true);if(!denied)assert.ok(calls.indexOf('fixturePushRegister')>calls.lastIndexOf('fixturePushPermission'));
  if(!denied){await prefs.getByRole('button',{name:'Send test to this device'}).click();await prefs.getByText('Test accepted by the notification service. Check your device alerts.').waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='fixturePushTest').length),1);}else assert.equal(await prefs.getByRole('button',{name:'Send test to this device'}).count(),0);await prefs.getByRole('button',{name:'Turn off all',exact:true}).click();await page.waitForFunction(()=>window.__choice&&!Object.values(window.__choice.choices).some(Boolean));assert.equal(await prefs.getByRole('checkbox',{name:/Yes, allow all communications/}).isChecked(),false);await prefs.getByRole('button',{name:'Tell us via support (optional)'}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length),2);console.log('390px one-tap consent: '+(denied==='unsupported'?'unsupported browser':denied?'native permission declined':'native permission granted')+', account saved, no duplicate panel, withdrawal verified');await page.close();
 }

 // The two first-PIN flows acknowledge the native choice inline; no
 // account write until successful authentication, no duplicated invitation.
 for(const width of [320,390,768,1280])for(const mode of ['new','create','recorded']){
  const scenario=width===320?'allow':width===390?'denied':width===768?'unsupported':'ios',prior=width===1280&&mode==='create';
  const page=await browser.newPage({viewport:{width,height:850},...(scenario==='ios'?{userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'}:{})});
  await page.addInitScript(({m,scenario,prior})=>{window.__calls=[];window.__fixtureAccountMode=m;window.__denyPush=scenario==='denied'?true:scenario==='unsupported'?'unsupported':false;window.__pendingNativePermission=m==='new'&&scenario==='allow';if(m==='recorded'||prior)window.__choice={version:1,revision:4,recorded:true,choices:prior?{appOrder:true,appOffers:true,whatsappService:true,whatsappOffers:true}:{appOrder:false,appOffers:false,whatsappService:true,whatsappOffers:false},whatsappVerification:'separate_verification_required'};},{m:mode,scenario,prior});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());await page.goto('http://127.0.0.1:5188/?store=1');
  await page.getByLabel('Mobile number').fill('9999990000');await page.getByRole('button',{name:'Continue',exact:true}).click();
  const offer=page.getByRole('dialog',{name:'WELLWITH offers and updates'});assert.equal(await offer.count(),0);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='manageCustomerStoreCommunicationPreferences'||c.name==='fixturePushPermission')),false);
  if(mode==='new')await page.getByLabel('Your name').fill('Fixture Shopper');
  await page.getByLabel(mode==='recorded'?'4-digit PIN':'Create 4-digit PIN',{exact:true}).fill('1234');
  const submit=page.getByRole('button',{name:mode==='new'?'Create account & continue':mode==='create'?'Create PIN & continue':'Sign in',exact:true}),choice=page.getByRole('checkbox',{name:/Choose notifications for order confirmations and delivery updates/});
  if(mode==='recorded'){assert.equal(await choice.count(),0);assert.equal(await submit.isEnabled(),true);}
  else{
   assert.equal(await choice.isChecked(),false);assert.equal(await submit.isEnabled(),false);
   await choice.check();if(width===320&&mode==='new'){assert.equal(await submit.isEnabled(),false,'Account creation requires native choice completion, not approval');await page.evaluate(()=>window.__resolveNativePermission(true));}await page.waitForFunction(()=>!document.querySelector('.login-card button.primary')?.disabled);
   assert.equal(await submit.isEnabled(),true);const before=await page.evaluate(()=>window.__calls.filter(c=>c.name==='fixturePushPermission'));assert.equal(before.length,['allow','denied'].includes(scenario)?1:0);assert.ok(before.every(c=>c.args.gesture));
   assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='manageCustomerStoreCommunicationPreferences'||c.name==='fixturePushRegister'||c.name==='createCustomerStorePin'||c.name==='registerCustomerStoreAccount')),false);
   if(scenario==='ios')await page.getByText(/add WELLWITH to your Home Screen to receive app alerts/).waitFor();
   await choice.uncheck();assert.equal(await submit.isEnabled(),false);await choice.check();assert.equal(await submit.isEnabled(),true);assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='fixturePushPermission').length),before.length,'No repeated permission prompt after re-tick');
   if(width===390&&mode==='new'){await page.evaluate(()=>window.__registrationFailure=true);await submit.click();await page.getByText('Fixture account creation failed',{exact:true}).waitFor();assert.equal(await offer.count(),0);assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='manageCustomerStoreCommunicationPreferences'||c.name==='fixturePushRegister')),false);await page.evaluate(()=>window.__registrationFailure=false);}
  }
  await submit.click();await page.getByText('Welcome, Fixture').waitFor();await page.waitForFunction(()=>window.__calls.some(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='read'));
  const allowed=mode!=='recorded'&&scenario==='allow';
  if(mode==='recorded'||prior){assert.equal(await offer.count(),0);assert.equal(await page.evaluate(()=>window.__choice.revision),4);assert.deepEqual(await page.evaluate(()=>window.__choice.choices),prior?{appOrder:true,appOffers:true,whatsappService:true,whatsappOffers:true}:{appOrder:false,appOffers:false,whatsappService:true,whatsappOffers:false});assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushRegister'||c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save')),false);}
  else{await page.waitForFunction(()=>window.__choice?.recorded);if(allowed)await page.waitForFunction(()=>window.__calls.some(c=>c.name==='fixturePushRegister'));assert.equal(await offer.count(),0);assert.deepEqual(await page.evaluate(()=>window.__choice.choices),{appOrder:allowed,appOffers:false,whatsappService:false,whatsappOffers:false});const calls=await page.evaluate(()=>window.__calls);const account=calls.findIndex(c=>c.name=== (mode==='new'?'registerCustomerStoreAccount':'createCustomerStorePin')),saved=calls.findIndex(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save');assert.ok(account>=0&&saved>account);assert.equal(calls.filter(c=>c.name==='fixturePushRegister').length,allowed?1:0);if(allowed)assert.deepEqual(calls.find(c=>c.name==='fixturePushRegister').args,{marketing:false});}
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  const nav=page.getByRole('navigation',{name:width<=760?'Mobile menu':'Customer menu'});
  await nav.getByRole('button',{name:'Account'}).click();await page.locator('.profile-signout').click();await page.getByLabel('Mobile number').waitFor();
  const beforeLogin=await page.evaluate(()=>window.__calls.filter(c=>c.name==='fixturePushPermission'||c.name==='fixturePushRegister'||c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length);
  await page.evaluate(()=>window.__fixtureAccountMode='pin');await page.getByLabel('Mobile number').fill('9999990000');await page.getByRole('button',{name:'Continue',exact:true}).click();await page.getByLabel('4-digit PIN',{exact:true}).fill('1234');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByText('Welcome, Fixture').waitFor();
  await page.waitForFunction(()=>window.__calls.filter(c=>c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='read').length>=2);
  assert.equal(await offer.count(),0);assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='fixturePushPermission'||c.name==='fixturePushRegister'||c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save').length),beforeLogin);
  console.log(width+'px '+mode+' '+scenario+': inline native acknowledgement, no duplicate invitation or login prompt, exact post-auth service-only binding');await page.close();
 }
 // Home-only compact Buy Again rail: real products/prices/cart logic, synthetic data.
 for(const width of [320,390,500,768,1280,1440]){
  const page=await browser.newPage({viewport:{width,height:850},reducedMotion:'reduce'});
  await page.addInitScript(()=>{window.__calls=[];window.__homeRailFixture=true;window.__choice={version:1,revision:1,recorded:true,choices:{appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false},whatsappVerification:'separate_verification_required'};});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');
  const rail=page.getByRole('region',{name:'Recently purchased products'});await rail.waitFor();const cards=rail.locator('.home-product-card');assert.equal(await cards.count(),4);
  await page.waitForFunction(()=>{const img=document.querySelector('.store-shell>header .brand img');return img?.complete&&img.naturalWidth>0;});
  assert.match(await page.locator('.store-shell>header .brand img').getAttribute('src'),/wellwith-store-mark-v1\.svg$/);
  assert.equal(await page.locator('.store-shell>header .brand img').getAttribute('alt'),'');
  assert.equal(await page.locator('.store-shell>header .brand strong').innerText(),'WELLWITH');
  assert.equal(await cards.nth(0).locator('.home-product-name').innerText(),'Sea Buckthorn Pulp');
  assert.equal(await cards.nth(1).locator('.home-product-name').innerText(),'Hair Oil');
  assert.equal(await cards.nth(2).locator('.home-product-name').innerText(),'Synthetic quantity offer bottle');
  assert.equal(await cards.nth(3).locator('.home-product-name').innerText(),'Synthetic catalogue product 33 with a particularly long catalogue name that must be readable');
  assert.match(await cards.nth(0).locator('.home-product-price strong').innerText(),/700/);assert.match(await cards.nth(0).locator('.home-product-price del').innerText(),/900/);
  assert.equal(await cards.nth(1).locator('.home-product-price del').count(),0);assert.match(await cards.nth(3).locator('.home-product-price strong').innerText(),/9,99,999\.99/);
  const geometry=await page.evaluate(()=>{const rail=document.querySelector('.home-product-rail'),first=rail.firstElementChild,price=first.querySelector('.home-product-price strong');return{height:first.getBoundingClientRect().height,priceBottom:price.getBoundingClientRect().bottom,overflow:rail.scrollWidth>rail.clientWidth+2,overflowPage:document.documentElement.scrollWidth>innerWidth+2,sectionHeight:document.querySelector('.home-recent-section').getBoundingClientRect().height};});
  assert.equal(geometry.overflowPage,false);if(width<=500){assert.ok(geometry.height<=205,width+'px card too tall '+geometry.height);assert.ok(geometry.priceBottom<560,width+'px price too far down '+geometry.priceBottom);}
  const next=page.getByRole('button',{name:'Next recent products'}),prev=page.getByRole('button',{name:'Previous recent products'});
  const readsBefore=await page.evaluate(()=>window.__calls.filter(c=>c.name==='getCustomerStoreData').length);
  if(geometry.overflow){await next.waitFor();assert.equal(await prev.isDisabled(),true);assert.ok((await next.boundingBox()).height>=44);await next.click();await page.waitForFunction(()=>document.querySelector('.home-product-rail').scrollLeft>2&&!document.querySelector('button[aria-label="Previous recent products"]').disabled);assert.equal(await prev.isDisabled(),false);for(let i=0;i<4&&!await next.isDisabled();i++){await next.click();await page.waitForTimeout(80);}await page.waitForFunction(()=>{const e=document.querySelector('.home-product-rail');return e.scrollLeft+e.clientWidth>=e.scrollWidth-3&&document.querySelector('button[aria-label="Next recent products"]').disabled;});assert.equal(await next.isDisabled(),true);for(let i=0;i<4&&!await prev.isDisabled();i++){await prev.click();await page.waitForTimeout(80);}await page.waitForFunction(()=>document.querySelector('.home-product-rail').scrollLeft<=2&&document.querySelector('button[aria-label="Previous recent products"]').disabled);}
  else assert.equal(await next.count(),0);
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='getCustomerStoreData').length),readsBefore,'rail navigation must not reload customer data');
  const firstAdd=cards.nth(0).getByRole('button',{name:'Add Sea Buckthorn Pulp to cart'});assert.ok((await firstAdd.boundingBox()).height>=44);await firstAdd.click();await cards.nth(0).getByRole('button',{name:'Increase Sea Buckthorn Pulp'}).waitFor();await cards.nth(0).getByRole('button',{name:'Decrease Sea Buckthorn Pulp'}).click();await firstAdd.waitFor();
  await cards.nth(2).getByRole('button',{name:'Add Synthetic quantity offer bottle to cart'}).click();await cards.nth(2).getByRole('button',{name:'Increase Synthetic quantity offer bottle'}).click();assert.match(await cards.nth(2).locator('.home-product-price strong').innerText(),/900/);await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('heading',{name:'Order summary'}).waitFor();assert.match(await page.locator('.payable').innerText(),/1,800/);
  assert.equal(await page.evaluate(()=>window.__calls.some(c=>c.name==='createCustomerCheckoutOrder'||c.name==='fixturePushPermission'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);
  console.log(width+'px Home compact Buy Again: price bottom '+Math.round(geometry.priceBottom)+', section '+Math.round(geometry.sectionHeight)+', official mark, scroll arrows, quantity price, no extra account load');await page.close();
 }
 // QR entry is the real dedicated store route, without the legacy store query.
 // Browser installation is simulated with an actual event object, never a real
 // install or permission request. All other requests stay in synthetic fixture.
 for(const width of [320,390,768,1280]){
  for(const mode of ['android-accepted','android-dismissed','ios','fallback','standalone']){
   const ios=mode==='ios',android=mode.startsWith('android')||mode==='fallback';
   const page=await browser.newPage({viewport:{width,height:850},userAgent:ios?'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile Safari/604.1':android?'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/134.0.0.0 Mobile Safari/537.36':undefined});
   await page.addInitScript(m=>{window.__calls=[];window.__installPrompts=0;const match=window.matchMedia.bind(window);window.matchMedia=q=>q==='(display-mode: standalone)'&&m==='standalone'?{matches:true,media:q,addListener(){},removeListener(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}}:match(q);},mode);
   await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
   await page.goto('http://127.0.0.1:5188/?install=1&source=qr&campaign=fixture');
   await page.getByRole('heading',{name:'Get the WELLWITH app'}).waitFor();
   const next=page.getByRole('link',{name:/Continue to WELLWITH store/});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),width+'px install overflow '+mode);
   assert.equal(await page.getByLabel('Mobile number').count(),0);assert.equal(await page.evaluate(()=>window.__calls.length),0);
   assert.equal(await page.evaluate(()=>window.__installPrompts),0);
   if(mode.startsWith('android')){
    await page.getByRole('heading',{name:'Install on your Android phone'}).waitFor();
    await page.evaluate(outcome=>{const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{window.__installPrompts++;};event.userChoice=Promise.resolve({outcome,platform:'fixture'});window.dispatchEvent(event);},mode.endsWith('accepted')?'accepted':'dismissed');
    const install=page.getByRole('button',{name:'Install WELLWITH',exact:true});await install.waitFor();const b=await install.boundingBox();assert.ok(b&&b.height>=44);assert.equal(await page.evaluate(()=>window.__installPrompts),0);
    await install.click();assert.equal(await page.evaluate(()=>window.__installPrompts),1);
    if(mode.endsWith('accepted')){await page.getByText('Installation requested. Complete the confirmation on your device.',{exact:true}).waitFor();assert.equal(await page.getByText('Already installed',{exact:true}).count(),0);await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')));await page.getByText('Already installed',{exact:true}).waitFor();}
    else{await page.getByText('Installation skipped. You can still shop or install later.',{exact:true}).waitFor();await page.getByRole('heading',{name:'Install on your Android phone'}).waitFor();}
   }else if(mode==='ios'){
    await page.getByRole('heading',{name:'Install on your iPhone or iPad'}).waitFor();await page.getByText('Add to Home Screen',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Install WELLWITH',exact:true}).count(),0);
   }else if(mode==='fallback'){await page.getByRole('heading',{name:'Install on your Android phone'}).waitFor();assert.ok(await page.getByText('Add to Home screen',{exact:true}).isVisible());}
   else{await page.getByText('Already installed',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Install WELLWITH',exact:true}).count(),0);}
   assert.equal(await page.evaluate(()=>window.__calls.length),0,'install page must not load account, write consent, register notifications or checkout');
   const href=new URL(await next.getAttribute('href'));assert.equal(href.origin,'http://127.0.0.1:5188');assert.equal(href.searchParams.has('install'),false);assert.equal(href.searchParams.get('source'),'qr');assert.equal(href.searchParams.get('campaign'),'fixture');
   const n=await next.boundingBox();assert.ok(n&&n.height>=44&&n.y+n.height<=850,'Continue must stay visible without scrolling '+width+'px '+mode);
   await next.click();await page.getByLabel('Mobile number').waitFor();assert.equal(new URL(page.url()).searchParams.has('install'),false);assert.equal(await page.evaluate(()=>window.__calls.length),0);
   await page.close();
  }
  console.log(width+'px: QR install Android acceptance/dismissal, iOS, no prompt, installed and normal sign-in verified');
 }
 // Signed-in entry stays before auth/customer reads until the person continues.
 const signed=await browser.newPage({viewport:{width:390,height:850}});
 await signed.addInitScript(()=>{window.__calls=[];});await signed.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
 await signed.goto('http://127.0.0.1:5188/?install=1&signedin=1');
 await signed.getByRole('heading',{name:'Get the WELLWITH app'}).waitFor();assert.equal(await signed.evaluate(()=>window.__calls.length),0);
 await signed.getByRole('link',{name:/Continue to WELLWITH store/}).click();await signed.getByText('Welcome, Fixture').waitFor();
 assert.equal(new URL(signed.url()).searchParams.has('install'),false);assert.ok(new URL(signed.url()).searchParams.has('signedin'));assert.equal(await signed.evaluate(()=>window.__calls.some(c=>c.name==='fixturePushRegister'||c.name==='createCustomerCheckoutOrder'||(c.name==='manageCustomerStoreCommunicationPreferences'&&c.args.action==='save'))),false);
 await signed.goto('http://127.0.0.1:5188/?install=1&policy=privacy');await signed.getByRole('heading',{name:'Privacy Policy',exact:true}).waitFor();
 await signed.goto('http://127.0.0.1:5188/?install=0');await signed.getByLabel('Mobile number').waitFor();
 await signed.close();

}finally{await browser.close();await vite.close();}
