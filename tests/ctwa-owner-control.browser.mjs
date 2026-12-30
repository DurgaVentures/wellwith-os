import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.CTWA_BROWSER_PORT||5238);
const prefill='Hi, I want to order WELLWITH Sea Buckthorn.';
const copy='ನಮಸ್ಕಾರ! 🌿 Welcome to WELLWITH Store!\nSea Buckthorn order ಮಾಡಬೇಕಾ? Order details ಇಲ್ಲೇ confirm ಮಾಡಿ. Secure paymentಗಾಗಿ Razorpay link ಕಳುಹಿಸುತ್ತೇವೆ.';
const fixture=`
export const onAuthStateChanged=(auth,cb)=>{const run=()=>cb(auth.currentUser);queueMicrotask(run);window.addEventListener('fixture-auth',run);return()=>window.removeEventListener('fixture-auth',run);};
export const collection=(_db,path)=>({path});
export const where=(field,op,value)=>({field,op,value});
export const limit=n=>({n});
export const query=(...x)=>x;
export const getDocsFromServer=async(q)=>{window.__productReads.push(q);return {size:1,docs:[{id:'synthetic-product',data:()=>({name:'Synthetic Pulp 300ml',sku:'pulp',status:'active'})}]};};
const denied=()=>Object.assign(Error('Not authorized'),{code:'functions/permission-denied'});
export const httpsCallable=(_f,name)=>async payload=>{
 const w=window;w.__calls.push({name,payload:JSON.parse(JSON.stringify(payload))});
 if(name==='manageWhatsAppWorkflowDrafts'&&payload.action==='list')return {data:{drafts:[],hasMore:false}};
 if(name==='manageWhatsAppCrmLeadWorkflow'&&payload.action==='status')return {data:{enabled:true,version:1,draftId:'synthetic-draft',draftRevision:1,routingMode:'legacy_default',canReviewIdentity:w.__owner,recent:[]}};
 if(name==='manageWhatsAppPulpCampaignOffer'){
  if(!w.__owner)throw denied();
  const preview={productId:'synthetic-product',productName:'Synthetic Pulp 300ml',productRevision:'b'.repeat(64),offerVersion:w.__offerVersion,reviewToken:'c'.repeat(64),mrpPaise:84900,discountPaise:10000,prepaidPaise:74900,floorPaise:70000,alreadyReviewed:w.__offerReviewed,collectionEnabled:false,codEnabled:false};
  if(payload.action==='review')return {data:preview};
  if(payload.action!=='save'||payload.confirmed!==true||payload.expectedProductRevision!==preview.productRevision||payload.reviewToken!==preview.reviewToken)throw Error('Unexpected offer mutation');
  if(w.__offerReceipt)return {data:{saved:true,appliedOfferVersion:w.__offerReceipt,offerVersion:w.__offerVersion,alreadyReviewed:true,collectionEnabled:false,codEnabled:false,replayed:true}};
  if(payload.expectedOfferVersion!==w.__offerVersion)throw Object.assign(Error('Version changed'),{code:'functions/failed-precondition'});
  w.__offerReviewed=true;w.__offerVersion++;w.__offerReceipt=w.__offerVersion;
  if(w.__offerLost){w.__offerLost=false;throw Error('Synthetic lost offer response');}
  return {data:{saved:true,appliedOfferVersion:w.__offerVersion,offerVersion:w.__offerVersion,alreadyReviewed:true,collectionEnabled:false,codEnabled:false}};
 }
 if(name==='manageWhatsAppPaymentLinkReadiness'){
  if(!w.__owner)throw denied();if(payload.action==='status')return {data:{state:w.__adActivated?'review_required':w.__connectionSaved?'staged_off':'not_staged',version:w.__connectionSaved?1:0,collectionEnabled:false}};
  if(payload.action==='review')return {data:{reviewToken:'d'.repeat(64),expectedVersion:0,offerVersion:1,ownerAmountPaise:100,prepaidPaise:74900,currency:'INR',signedCaptureVerified:true,providerCheckRequired:true,collectionEnabled:false}};
  if(payload.action!=='commit'||payload.confirmed!==true||payload.expectedVersion!==0||payload.reviewToken!=='d'.repeat(64))throw Error('Unexpected connection mutation');
  w.__connectionSaved=true;if(w.__connectionLost){w.__connectionLost=false;throw Error('Synthetic lost connection response');}return {data:{saved:true,version:1,collectionEnabled:false}};
 }
 if(name==='manageWhatsAppPaymentLinkActivation'){
  if(!w.__owner)throw denied();if(payload.action==='status'){if(w.__activationStatusError)throw Error('Synthetic unavailable status');return {data:{state:w.__adActivated?'enabled':w.__connectionSaved?'off':'not_staged',...(w.__adActivated?{reviewedAdId:w.__activatedAd}:{}),createSendReleaseEnabled:w.__adRelease===true,captureReconciliationEnabled:true,ctwaEnrollmentChanged:false}};}
  if(payload.action==='review')return {data:{reviewToken:'e'.repeat(64),adId:payload.adId,expectedActivationVersion:0,prepaidPaise:74900,currency:'INR',createSendReleaseEnabled:w.__adRelease===true,captureReconciliationEnabled:true,ctwaEnrollmentChanged:false}};
  if(payload.action!=='commit'||w.__adRelease!==true||payload.confirmed!==true||payload.expectedActivationVersion!==0||payload.reviewToken!=='e'.repeat(64))throw Error('Activation must not commit while protected release OFF');w.__adActivated=true;w.__activatedAd=payload.adId;return {data:{saved:true,activationVersion:1,createSendReleaseEnabled:true,captureReconciliationEnabled:true,ctwaEnrollmentChanged:false}};
 }
 if(name!=='manageWhatsAppCtwaOrdering')throw Error('Unexpected fixture call');
 if(!w.__owner)throw denied();
 if(payload.action==='status')return {data:{...w.__status}};
 if(payload.action==='review'){
  if(w.__hold){await new Promise(resolve=>w.__release=resolve);w.__hold=false;}
  return {data:{...w.__status,proposal:{adId:payload.adId,productId:payload.productId,sku:payload.sku},expectedVersion:w.__status.version,ready:w.__ready===true,blocker:w.__ready?'':(w.__blocker||'release_disabled'),...(w.__ready?{reviewHash:'a'.repeat(64),offer:{mrpPaise:84900,prepaidPaise:74900,revision:w.__offerVersion||1}}:{})}};
 }
 if(!['enable','disable'].includes(payload.action))throw Error('Unexpected mutation');
 if(w.__holdMutation){await new Promise(resolve=>w.__releaseMutation=resolve);w.__holdMutation=false;}
 if(w.__receipts[payload.requestId])return {data:{...w.__status,replayed:true,applied:w.__receipts[payload.requestId]}};
 if(payload.expectedVersion!==w.__status.version)throw Object.assign(Error('Version changed'),{code:'functions/aborted'});
 if(payload.action==='enable'&&!w.__ready)throw Object.assign(Error('Not ready'),{code:'functions/failed-precondition'});
 const applied={enabled:payload.action==='enable',version:w.__status.version+1};w.__receipts[payload.requestId]=applied;
 w.__status={...w.__status,...applied,adId:payload.adId??w.__status.adId,productId:payload.productId??w.__status.productId,sku:payload.sku??w.__status.sku};
 if(w.__lost){w.__lost=false;throw Error('Synthetic lost response');}
 return {data:{...applied,replayed:false}};
};
`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-ctwa-owner-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture'),props:{legacyMode:true}});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner'}},functions={},db={},app=null;`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,owner=true){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner})=>{window.__calls=[];window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};const saved=sessionStorage.getItem('fixture-reload-config');if(saved){Object.assign(window,JSON.parse(saved));}},{copy,prefill,owner});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();if(owner)await p.getByText('Advanced settings and drafts',{exact:true}).click();return p;
 }
 const writes=p=>p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppCtwaOrdering'&&['enable','disable'].includes(x.payload.action)).map(x=>x.payload));
 for(const width of [320,390,768,1280]){
  const p=await open(width),head=p.getByRole('button',{name:/Prepaid ad orders/});
  await head.waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppCtwaOrdering').length),0);
  await head.click();await p.getByText('Ordering is off',{exact:true}).waitFor();await p.getByRole('option',{name:/Synthetic Pulp/}).waitFor({state:'attached'});
  await p.getByRole('button',{name:'Verify payment connection',exact:true}).click();
  await p.getByRole('button',{name:'Save verified connection',exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPaymentLinkReadiness'&&x.payload.action==='commit').length),0);
  if(width===320)await p.evaluate(()=>window.__connectionLost=true);
  await p.getByRole('button',{name:'Save verified connection',exact:true}).click();
  if(width===320){await p.getByText('Result not confirmed. Retry the exact reviewed connection, or check status. Do not activate ordering.',{exact:true}).waitFor();await p.getByRole('button',{name:'Save verified connection',exact:true}).click();const exact=await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPaymentLinkReadiness'&&x.payload.action==='commit').map(x=>x.payload));assert.deepEqual(exact[0],exact[1]);}
  await p.getByText('Verified connection saved. Customer ordering is off.',{exact:true}).waitFor();assert.equal((await writes(p)).length,0);
  const a=p.getByLabel('Specific Meta ad ID'),review=p.getByRole('button',{name:'Review readiness',exact:true});
  assert(await review.isDisabled());const adReview=p.getByRole('button',{name:'Review exact ad activation',exact:true});assert(await adReview.isDisabled());await a.fill('12345');assert(await review.isDisabled());await adReview.click();await p.getByText('Protected customer collection release is OFF. No activation can be saved yet.',{exact:true}).waitFor();assert(await p.getByRole('button',{name:'Confirm reviewed ad activation',exact:true}).isDisabled());assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPaymentLinkActivation'&&x.payload.action==='commit').length),0);await a.fill('99999');assert.equal(await p.getByRole('button',{name:'Confirm reviewed ad activation',exact:true}).count(),0);await a.fill('12345');
  if(width===390){await p.evaluate(()=>window.__adRelease=true);await p.getByRole('button',{name:'Check activation status',exact:true}).click();await adReview.click();const commit=p.getByRole('button',{name:'Confirm reviewed ad activation',exact:true});await commit.waitFor();assert(await commit.isEnabled());assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPaymentLinkActivation'&&x.payload.action==='commit').length),0);await commit.click();await p.getByText('Payment connection configured for the reviewed ad. Review readiness before opening customer ordering.',{exact:true}).waitFor();assert.equal((await writes(p)).length,0);}
  await p.getByRole('button',{name:'Review offer',exact:true}).click();await p.getByText('₹749',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPulpCampaignOffer'&&x.payload.action==='save').length),0);
  if(width===320)await p.evaluate(()=>window.__offerLost=true);
  await p.getByRole('button',{name:'Save reviewed offer',exact:true}).click();
  if(width===320){await p.getByRole('button',{name:'Retry exact offer save',exact:true}).waitFor();await p.getByRole('button',{name:'Retry exact offer save',exact:true}).click();const exact=await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppPulpCampaignOffer'&&x.payload.action==='save').map(x=>x.payload));assert.equal(exact.length,2);assert.deepEqual(exact[0],exact[1]);}
  await p.getByText('Current campaign offer reviewed.',{exact:true}).waitFor();assert(await review.isEnabled());
  await review.click();await p.getByText('Not ready to activate',{exact:true}).waitFor();assert.equal(await p.getByRole('button',{name:'Enable prepaid orders',exact:true}).count(),0);
  assert.equal((await writes(p)).length,0);
  await p.evaluate(()=>window.__blocker='provider_reachability_stale');await review.click();await p.getByText('The scoped payment connection check needs refreshing before activation.',{exact:true}).waitFor();assert.equal((await writes(p)).length,0);
  assert.deepEqual(await p.evaluate(()=>window.__productReads),[[{path:'products'},{field:'sku',op:'==',value:'pulp'},{n:2}]]);
  await p.evaluate(()=>window.__ready=true);
  await review.click();await p.getByText('Exact configuration verified',{exact:true}).waitFor();
  await a.fill('99999');assert.equal(await p.getByRole('button',{name:'Enable prepaid orders',exact:true}).count(),0);
  await a.fill('12345');await review.click();const enable=p.getByRole('button',{name:'Enable prepaid orders',exact:true});await enable.waitFor();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await p.evaluate(()=>window.__lost=true);await enable.click();await p.getByText('Previous request needs confirmation',{exact:true}).waitFor();
  // Another operator disabled after the lost response. Exact receipt still answers original applied version.
  await p.evaluate(()=>{window.__status.enabled=false;window.__status.version=2;});
  await p.getByRole('button',{name:'Retry exact request',exact:true}).click();await p.getByText('Original request confirmed. Refreshing current status.',{exact:true}).waitFor();
  const sent=await writes(p);assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0].sku,'pulp');assert.equal(sent[0].productId,'synthetic-product');assert.equal(sent[0].adId,'12345');assert.equal(sent[0].expectedVersion,0);
  assert.equal(await p.evaluate(()=>sessionStorage.getItem('ww-ctwa-ordering-pending-v1:fixture-owner')),null);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await p.close();console.log('CTWA actual Workflows owner controls, blocked/review/input/replay, no overflow PASS '+width);
 }
 for(const width of [320,390,768,1280]){
  const p=await open(width),head=p.getByRole('button',{name:/Prepaid ad orders/});
  await head.click();await p.getByText('Ordering is off',{exact:true}).waitFor();await p.getByRole('option',{name:/Synthetic Pulp/}).waitFor({state:'attached'});
  await p.evaluate(()=>{window.__connectionSaved=true;window.__offerReviewed=true;window.__offerVersion=1;window.__adRelease=true;window.__ready=true;});
  await p.getByRole('button',{name:'Check status',exact:true}).click();await p.getByText('Verified connection saved. Customer ordering is off.',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Check activation status',exact:true}).click();await p.getByLabel('Specific Meta ad ID').fill('12345');await p.getByRole('button',{name:'Review exact ad activation',exact:true}).click();await p.getByRole('button',{name:'Confirm reviewed ad activation',exact:true}).click();
  const configured=p.getByText('Payment connection configured for ad 12345.',{exact:true});await configured.waitFor();
  // The staging-only endpoint intentionally returns review_required after activation.
  await p.getByRole('button',{name:'Check status',exact:true}).click();await p.getByRole('button',{name:'Check status',exact:true}).isEnabled();
  await configured.waitFor();assert.equal(await p.getByText('Saved connection requires review.',{exact:true}).count(),0);
  await p.getByRole('button',{name:'Review offer',exact:true}).click();await p.getByText('Current campaign offer reviewed.',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Review readiness',exact:true}).click();await p.getByRole('button',{name:'Enable prepaid orders',exact:true}).click();await p.getByText('Configured · readiness checked before each action',{exact:true}).waitFor();
  const enrolled=p.getByText('Configured for the enrolled ad. Live readiness is checked before each action.',{exact:true});await enrolled.waitFor();assert.equal((await writes(p)).length,1);
  assert.equal(await p.getByText(/Customer ordering remains off/).count(),0);
  await p.getByRole('button',{name:'Refresh prepaid ordering'}).click();await enrolled.waitFor();
  await p.evaluate(()=>sessionStorage.setItem('fixture-reload-config',JSON.stringify({__status:window.__status,__adActivated:true,__activatedAd:'12345',__adRelease:true,__connectionSaved:true,__offerReviewed:true,__offerVersion:1,__ready:true})));
  await p.reload({waitUntil:'domcontentloaded'});await p.getByText('Advanced settings and drafts',{exact:true}).click();await head.click();await enrolled.waitFor();await configured.waitFor();assert.equal(await p.getByLabel('Specific Meta ad ID').inputValue(),'12345');assert.equal((await writes(p)).length,0);
  // A genuine failed status must not be disguised as an active provider connection.
  await p.evaluate(()=>window.__activationStatusError=true);await p.getByRole('button',{name:'Check activation status',exact:true}).click();await p.getByText(/Unable to verify activation/).waitFor();await p.getByText('Exact payment connection status not verified. Check activation status.',{exact:true}).waitFor();assert.equal(await configured.count(),0);assert.equal(await enrolled.count(),0);
  await p.evaluate(()=>{window.__activationStatusError=false;window.__activatedAd='99999';});await p.getByRole('button',{name:'Check activation status',exact:true}).click();await p.getByText('Configured ad differs from ordering configuration. Review before relying on automation.',{exact:true}).waitFor();assert.equal(await enrolled.count(),0);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);assert.equal((await writes(p)).length,0);await p.close();console.log('CTWA activated exact ad, stale staging status, enrollment refresh/reload, genuine failure/mismatch PASS '+width);
 }
 const diagnostic=await open(390);
 await diagnostic.evaluate(()=>{window.__status.recentRuns=['exact_ad_click_held','exact_ad_click_missing_held','exact_ad_click_length_held','exact_ad_click_format_held'].map(result=>({result,createdAt:'2026-12-30T06:14:37.000Z'}));});
 await diagnostic.getByRole('button',{name:/Prepaid ad orders/}).click();await diagnostic.getByText('Recent workflow results (last 20)',{exact:true}).click();
 for(const label of ['Exact ad received; click token missing or invalid (older diagnostic).','Exact ad received; Meta click token missing.','Exact ad received; Meta click token exceeds the safe size limit.','Exact ad received; Meta click token format invalid.'])await diagnostic.getByText(label,{exact:true}).waitFor();
 assert.equal((await writes(diagnostic)).length,0);await diagnostic.close();
 const denied=await open(390,false);assert.equal(await denied.getByRole('button',{name:/Prepaid ad orders/}).count(),0);assert.equal((await writes(denied)).length,0);await denied.close();
 const p=await open(390);await p.getByRole('button',{name:/Prepaid ad orders/}).click();await p.getByText('Ordering is off',{exact:true}).waitFor();await p.getByLabel('Specific Meta ad ID').fill('12345');await p.evaluate(()=>{window.__offerReviewed=true;window.__offerVersion=1;});await p.getByRole('button',{name:'Review offer',exact:true}).click();await p.getByText('Current campaign offer reviewed.',{exact:true}).waitFor();await p.evaluate(()=>{window.__hold=true;window.__ready=true;});
 await p.getByRole('button',{name:'Review readiness',exact:true}).click();await p.waitForFunction(()=>typeof window.__release==='function');
 await p.evaluate(()=>{window.__switch(false);window.__release();});await p.getByRole('button',{name:/Prepaid ad orders/}).waitFor({state:'detached'});assert.equal((await writes(p)).length,0);await p.close();console.log('CTWA denied role and delayed review account-switch no mutation PASS');

 const a=await open(390);await a.getByRole('button',{name:/Prepaid ad orders/}).click();await a.getByText('Ordering is off',{exact:true}).waitFor();await a.getByRole('option',{name:/Synthetic Pulp/}).waitFor({state:'attached'});await a.getByLabel('Specific Meta ad ID').fill('12345');await a.evaluate(()=>{window.__offerReviewed=true;window.__offerVersion=1;window.__ready=true;});await a.getByRole('button',{name:'Review offer',exact:true}).click();await a.getByText('Current campaign offer reviewed.',{exact:true}).waitFor();await a.getByRole('button',{name:'Review readiness',exact:true}).click();await a.getByRole('button',{name:'Enable prepaid orders',exact:true}).waitFor();
 await a.evaluate(()=>window.__holdMutation=true);await a.getByRole('button',{name:'Enable prepaid orders',exact:true}).click();await a.waitForFunction(()=>typeof window.__releaseMutation==='function');
 await a.evaluate(()=>{window.__switch(false);window.__releaseMutation();});await a.getByRole('button',{name:/Prepaid ad orders/}).waitFor({state:'detached'});
 await a.waitForFunction(()=>window.__status.enabled===true);assert.equal((await writes(a)).length,1);
 assert(await a.evaluate(()=>sessionStorage.getItem('ww-ctwa-ordering-pending-v1:fixture-owner')));
 await a.evaluate(()=>window.__switch(true,'fixture-owner'));await a.getByText('Advanced settings and drafts',{exact:true}).click();await a.getByText('Previous request needs confirmation',{exact:true}).waitFor();assert.equal((await writes(a)).length,1);
 await a.getByRole('button',{name:'Retry exact request',exact:true}).click();await a.getByText('Original request confirmed. Refreshing current status.',{exact:true}).waitFor();
 const aa=await writes(a);assert.equal(aa.length,2);assert.deepEqual(aa[0],aa[1]);assert.equal(await a.evaluate(()=>sessionStorage.getItem('ww-ctwa-ordering-pending-v1:fixture-owner')),null);await a.close();console.log('CTWA pending activation survives account switch; explicit exact recovery only PASS');
}finally{await browser?.close();await vite.close();}

