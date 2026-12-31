import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const fixture={
 customer:{name:'Fixture Shopper',mobile:'9999990000',shippingAddress:'Fixture address 12',city:'Mangaluru',state:'Karnataka',pincode:'575002'},
 products:[
  {id:'p1',sku:'pulp',name:'Sea Buckthorn Pulp',category:'Juice',description:'Fixture product description.',imageUrl:'',unit:'bottle',price:750,minimumOnlinePrice:650,retailPrice:800,mrp:849,isCustomerPrice:true,quantityOffer:{productId:'p1',active:true,tiers:[{minQuantity:2,unitPricePaise:72500},{minQuantity:3,unitPricePaise:70000},{minQuantity:4,unitPricePaise:67500}],startsAt:'',endsAt:'',version:1},healthConcernTags:['general-nutrition']},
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
  if(id==='\0fixture:firebase/auth')return `export function onAuthStateChanged(auth,cb){window.__switchUser=uid=>{auth.currentUser=uid?{uid}:null;cb(auth.currentUser);};queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}export async function signInWithCustomToken(auth){auth.currentUser={uid:'fixture'};}export async function signOut(auth){auth.currentUser=null;}`;
  if(id==='\0fixture:firebase/functions')return `const fixture=${JSON.stringify(fixture)},orderStatusFixture=${JSON.stringify(orderStatusFixture)},supportFixture=${JSON.stringify(supportFixture)};export const httpsCallable=(_,name)=>async(args)=>{window.__calls.push({name,args});if(name==='checkCustomerStoreMobile')return {data:{registered:window.__fixtureAccountMode!=='new',pinConfigured:!['new','create'].includes(window.__fixtureAccountMode)}};if(['customerStoreLogin','createCustomerStorePin','registerCustomerStoreAccount'].includes(name))return {data:{customToken:'fixture',mustChangePin:false}};if(name==='getCustomerStoreData')return {data:window.__fixtureBlankAddress?{...fixture,customer:{...fixture.customer,shippingAddress:'',city:'',state:'',pincode:''}}:window.__fixtureOrderStatus?{...fixture,...orderStatusFixture}:window.__homeRailFixture?{...fixture,recentlyPurchasedProductIds:['p1','p2','density-offer','density-32']}:fixture};if(name==='manageCustomerStoreCommunicationPreferences'){const empty={appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false};if(args.action==='save'){if(window.__preferenceSaveFailure==='before')throw new Error('Fixture connection interrupted');window.__choice={version:1,revision:(window.__choice?.revision??0)+1,recorded:true,choices:args.choices,whatsappVerification:'separate_verification_required'};if(window.__preferenceSaveFailure==='after')throw new Error('Fixture response lost');}return {data:window.__choice??{version:1,revision:0,recorded:false,choices:empty,whatsappVerification:'separate_verification_required'}};}if(name==='getCustomerStoreRecommendation')return {data:{recommendation:args.triggerProductId==='density-rec'?{campaignId:'fixture-combo',type:'cross_sell',headline:'Fixture combo',message:'Synthetic cross-sell fixture',ctaLabel:'Add fixture combo',triggerProductId:'density-rec',recommendedProductId:'p2'}:null}};if(window.__fixtureSupport&&name==='getCustomerSupportTickets'){window.__fixtureTickets??=structuredClone(supportFixture);return {data:{tickets:window.__fixtureTickets}};}if(window.__fixtureSupport&&name==='createCustomerSupportTicket'){const ticket={id:'created',ticketNumber:'WW-FIXTURE-CREATED',category:args.category,subject:args.subject,status:'open',createdAt:'2026-12-24T13:00:00Z',updatedAt:'2026-12-24T13:00:00Z',messages:[{id:'created-msg',authorType:'customer',message:args.message,createdAt:'2026-12-24T13:00:00Z'}]};window.__fixtureTickets.push(ticket);return {data:{ticket}};}if(window.__fixtureSupport&&name==='replyCustomerSupportTicket'){window.__fixtureTickets.find(t=>t.id===args.ticketId).messages.push({id:'reply-msg',authorType:'customer',message:args.message,createdAt:'2026-12-24T13:00:00Z'});return {data:{}};}if(name==='createCustomerCheckoutOrder'&&args.action==='newYearSummary')return {data:{newYearOffer:window.__ineligible?null:{offerId:'new_year_2027',productId:'p1',productName:'Sea Buckthorn Pulp',includeOneFreeNewYearGift:true,amountPaise:70000,endsAtMs:Date.parse('2027-01-01T18:30:00Z'),available:true,reserved:false}}};if(name==='createCustomerCheckoutOrder')return {data:{internalOrderId:'fixture',razorpayOrderId:'order_fixture',amount:70000,currency:'INR',keyId:'fixture',customerName:'Fixture Shopper',customerMobile:'9999990000'}};return {data:{tickets:[]}};};`;
 },
 transform(_,id){
  if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import App from './app/App.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(App,{target:document.getElementById('app')});`;
  if(id.endsWith('/src/app/AppShell.svelte'))return `<p>Staff fixture not used</p>`;
  if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:new URLSearchParams(location.search).has('signedin')?{uid:'fixture'}:null};export const functions={};`;
  if(id.endsWith('/modules/customerStore/customerPush.ts'))return `export async function sendStorePushTest(){window.__calls.push({name:'fixturePushTest'});}export async function reconcileStorePushBinding(){}export async function disableStorePush(){window.__device={enabled:false,marketing:false,bindingId:''};}export async function storePushSupported(){return true}export async function readStorePush(){return window.__device??{enabled:false,marketing:false,bindingId:''}}export async function requestStorePushPermission(){if(window.__denyPush==='unsupported')return false;window.__calls.push({name:'fixturePushPermission',args:{gesture:navigator.userActivation.isActive}});return !window.__denyPush;}export async function registerAllowedStorePush(marketing,uid){if(uid!=='fixture'||!window.__choice?.recorded||!window.__choice.choices.appOrder||marketing!==window.__choice.choices.appOffers)throw new Error('Unverified account permission');window.__calls.push({name:'fixturePushRegister',args:{marketing}});return window.__device={enabled:true,marketing,bindingId:'fixture'}}export async function enableStorePush(marketing){if(!await requestStorePushPermission())throw new Error('Fixture denied');return registerAllowedStorePush(marketing,'fixture')}`;
 }
},svelte()]});
await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,1280]){
  const page=await browser.newPage({viewport:{width,height:850}});
  await page.addInitScript(()=>{window.__calls=[];window.__now=Date.parse('2026-12-31T18:31:00Z');Date.now=()=>window.__now;window.__choice={version:1,revision:1,recorded:true,choices:{appOrder:false,appOffers:false,whatsappService:false,whatsappOffers:false}};window.Razorpay=class{constructor(options){window.__checkout=options;}on(){}open(){window.__opened=true;}};});
  await page.route('**/*',route=>['127.0.0.1','localhost'].includes(new URL(route.request().url()).hostname)?route.continue():route.abort());
  await page.goto('http://127.0.0.1:5188/?store=1&signedin=1');await page.getByText('Welcome, Fixture').waitFor();
  const home=page.getByRole('region',{name:'New Year offer'});await home.waitFor();assert.ok(await home.getByText(/₹700/).isVisible());
  assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&c.args.action==='newYearSummary').length),1);
  await page.getByRole('button',{name:'View Sea Buckthorn Pulp',exact:true}).first().click();
  const detail=page.getByRole('region',{name:'New Year product offer'});await detail.waitFor();assert.ok(await detail.getByText('₹700 · New Year offer',{exact:true}).isVisible());assert.ok(await detail.getByText(/FREE gift/).isVisible());
  const geometry=await page.evaluate(()=>({offer:document.querySelector('.new-year-detail').getBoundingClientRect().top,regular:document.querySelector('.product-detail-price').getBoundingClientRect().top,overflow:document.documentElement.scrollWidth>innerWidth+2}));assert.ok(geometry.offer<geometry.regular&&!geometry.overflow,JSON.stringify(geometry));
  assert.ok(await page.getByText('Regular purchase',{exact:true}).isVisible());assert.ok(await page.getByRole('region',{name:'Quantity offers'}).getByText(/725/).isVisible());
  if(width===390){await page.getByRole('button',{name:/Add to cart/}).click();await page.getByRole('button',{name:/View cart/}).click();await page.getByRole('button',{name:'Use offer ₹700'}).click();}else await detail.getByRole('button',{name:'Buy offer ₹700'}).click();
  const banner=page.getByRole('region',{name:'New Year checkout'});await banner.waitFor();assert.ok(await banner.getByText(/One FREE gift/i).isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),String(width)+' cart overflow');
  await page.getByRole('button',{name:/Pay.*700/}).click();await page.waitForFunction(()=>window.__opened);
  const payload=await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&!c.args.action).at(-1).args);assert.equal(payload.offerId,'new_year_2027');assert.equal(payload.paymentMode,'prepaid');assert.deepEqual(payload.items,[{productId:'p1',quantity:1}]);assert.equal(payload.expectedAmountPaise,70000);
  await page.evaluate(()=>{window.__now=Date.parse('2027-01-01T18:30:00Z')});await banner.getByText(/Offer expired or needs review/).waitFor();
  await page.getByRole('button',{name:/Pay/}).click();await page.getByText(/New Year offer has expired or needs review/).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&!c.args.action).length),1);
  if(width===390){await page.evaluate(()=>{window.__now=Date.parse('2026-12-31T18:31:00Z');window.__ineligible=true;window.__switchUser('different-account');});await page.getByText('Welcome, Fixture').waitFor();await page.waitForFunction(()=>window.__calls.filter(c=>c.name==='createCustomerCheckoutOrder'&&c.args.action==='newYearSummary').length>=2);assert.equal(await page.getByRole('region',{name:'New Year offer'}).count(),0);}
  await page.close();console.log(width+' automatic home, first product price, regular tiers, cart selection and cutoff verified');
 }
}finally{await browser.close();await vite.close();}
