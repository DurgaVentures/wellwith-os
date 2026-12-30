import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.OWNER_PILOT_BROWSER_PORT||5244);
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
 if(name==='manageWhatsAppOwnerPaymentPilot'){
  if(!w.__owner||!w.__superAdmin)throw denied();
  const common={state:w.__pilotState,verificationState:w.__pilotVerify,amountPaise:100,currency:'INR',notSale:true,orderCollectionEnabled:false,profileLast4:w.__pilotState==='not_armed'?null:'1234',...(w.__pilotState==='armed'?{...(w.__pilotExpiry>Date.now()?{keyword:'WW OWNER INR1 TEST '+'a'.repeat(32)}:{}),expiresAtMs:w.__pilotExpiry}:{} )};
  if(payload.action==='status')return {data:{...common,automationEnabled:!w.__pilotBlocked}};
  if(payload.action!=='arm'||payload.confirmed!==true||payload.recipient!=='9876541234'||Object.keys(payload).length!==3)throw Error('Unexpected arm payload');
  if(w.__pilotBlocked)throw Object.assign(Error('Disabled'),{code:'functions/failed-precondition'});
  if(w.__pilotError)throw Object.assign(Error(w.__pilotError),{code:'functions/failed-precondition',details:{private:'SYNTHETIC_PRIVATE_DETAIL'}});
  if(w.__pilotHold)await new Promise(r=>w.__releasePilot=r);
  if(w.__pilotState==='not_armed'){w.__pilotArms++;w.__pilotState='armed';}
  if(w.__pilotLost){w.__pilotLost=false;throw Error('Synthetic lost arm response');}
  return {data:{...common,state:'armed',profileLast4:'1234',keyword:'WW OWNER INR1 TEST '+'a'.repeat(32),expiresAtMs:w.__pilotExpiry}};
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
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-owner-pilot-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture'),props:{legacyMode:true}});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid,getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner',getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})}},functions={},db={},app=null;`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,owner=true,superAdmin=owner){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner,superAdmin})=>{window.__calls=[];window.__superAdmin=superAdmin;window.__pilotState='not_armed';window.__pilotVerify='not_created';window.__pilotExpiry=Date.now()+1800000;window.__pilotArms=0;window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};},{copy,prefill,owner,superAdmin});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();if(owner)await p.getByText('Advanced settings and drafts',{exact:true}).click();return p;
 }
 const calls=p=>p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOwnerPaymentPilot').map(x=>x.payload));
 const opener=p=>p.getByRole('button',{name:/Automated owner payment test/});
 for(const width of [320,390,768,1280]){
  const p=await open(width);await opener(p).waitFor();assert.equal((await calls(p)).length,0);
  await opener(p).click();const arm=p.getByRole('button',{name:'Arm one real ₹1 test',exact:true});await arm.waitFor();assert.deepEqual(await calls(p),[{action:'status'}]);assert(await arm.isDisabled());
  await p.getByLabel('Your own mobile (10 digits)').fill('123');assert(await arm.isDisabled());await p.getByLabel('Your own mobile (10 digits)').fill('9876541234');assert(await arm.isEnabled());
  if(width===320)await p.evaluate(()=>window.__pilotLost=true);
  await arm.click();
  if(width===320){await p.getByText('Previous arm request needs confirmation.',{exact:false}).waitFor();assert.equal((await calls(p)).filter(x=>x.action==='arm').length,1);await p.getByRole('button',{name:'Check pilot status',exact:true}).click();}
  await p.getByText('Verified mobile ···· 1234',{exact:true}).waitFor();const copy=p.getByRole('button',{name:'Copy private keyword',exact:true});await copy.waitFor();assert.equal(await p.getByText('WW OWNER INR1 TEST '+'a'.repeat(32),{exact:true}).count(),1);
  assert.equal(await p.getByRole('link',{name:/Razorpay/}).count(),0);assert.equal(await p.getByRole('button',{name:/Confirm and create/}).count(),0);
  const sent=(await calls(p)).filter(x=>x.action==='arm');assert.deepEqual(sent,[{action:'arm',recipient:'9876541234',confirmed:true}]);assert.equal(await p.evaluate(()=>window.__pilotArms),1);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.evaluate(()=>{window.__pilotState='pay_sent';window.__pilotVerify='link_created';});await p.getByRole('button',{name:'Check pilot status',exact:true}).click();await p.getByText('Pay Now sent',{exact:true}).waitFor();assert.equal(await copy.count(),0);assert.equal(await p.getByText('₹1 payment verified',{exact:true}).count(),0);
  await p.evaluate(()=>window.__pilotVerify='verified_capture');await p.getByRole('button',{name:'Check pilot status',exact:true}).click();await p.getByText('₹1 payment verified',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>sessionStorage.getItem('ww-owner-inr1-pilot-pending-v1:fixture-owner')),null);await p.close();console.log('Automated owner pilot four-width no auto call, one arm, private keyword, capture status PASS '+width);
 }
 const denied=await open(390,false,false);assert.equal(await opener(denied).count(),0);assert.equal((await calls(denied)).length,0);await denied.close();
 const owner=await open(390,true,false);await owner.getByRole('button',{name:/Prepaid ad orders/}).waitFor();assert.equal(await opener(owner).count(),0);assert.equal((await calls(owner)).length,0);await owner.close();
 const b=await open(390);await b.evaluate(()=>window.__pilotBlocked=true);await opener(b).click();await b.getByText('The automated pilot is not enabled.',{exact:true}).waitFor();assert.equal(await b.getByRole('button',{name:'Arm one real ₹1 test',exact:true}).count(),0);await b.close();
 const exact=await open(390);await opener(exact).click();
 const cases=[
  ['Exact active Super Admin own phone required.','The test mobile does not match your active Super Admin profile. Check your profile, then check pilot status.'],
  ['Exact unique active Super Admin phone required.','The test mobile could not be matched to a unique active Super Admin profile. Check your profile and pilot status.'],
  ['Owner phone belongs to another staff profile.','This mobile is already linked to another staff profile. Use your own verified mobile and check pilot status.'],
  ['Owner phone uniqueness needs review.','Staff mobile uniqueness could not be verified. Review staff profiles and check pilot status.'],
  ['Owner Authentication identity needs review.','Your sign-in identity needs verification. Check your account and pilot status.'],
  ['Owner Authentication phone conflicts with the test recipient.','Your sign-in phone conflicts with the test mobile. Use your own verified mobile and check pilot status.'],
  ['A signed inbound within the service window from the exact Super Admin own phone is required.','No fresh verified WhatsApp message was found from your own mobile. Send a normal message to WELLWITH, then check pilot status.'],
  ['SYNTHETIC_PRIVATE_SERVER_ERROR','The pilot could not be armed. Check that your own active Super Admin mobile has sent a fresh message to the business WhatsApp. Check status before trying again.'],
  ['Owner phone belongs to another staff profile. SYNTHETIC_PRIVATE_DETAIL','The pilot could not be armed. Check that your own active Super Admin mobile has sent a fresh message to the business WhatsApp. Check status before trying again.']
 ];
 for(const [backend,expected] of cases){await exact.evaluate(value=>window.__pilotError=value,backend);await exact.getByLabel('Your own mobile (10 digits)').fill('9876541234');await exact.getByRole('button',{name:'Arm one real ₹1 test',exact:true}).click();await exact.getByRole('alert').filter({hasText:expected}).waitFor();assert.equal(await exact.getByText('SYNTHETIC_PRIVATE_DETAIL',{exact:false}).count(),0);assert.equal(await exact.getByText('SYNTHETIC_PRIVATE_SERVER_ERROR',{exact:false}).count(),0);assert.equal(await exact.evaluate(()=>window.__pilotArms),0);await exact.getByRole('button',{name:'Check pilot status',exact:true}).click();await exact.getByRole('button',{name:'Arm one real ₹1 test',exact:true}).waitFor();}
 await exact.close();console.log('Exact safe pilot error copy and generic unknown/private-detail suppression PASS');
 const expired=await open(390);await expired.evaluate(()=>{window.__pilotState='armed';window.__pilotExpiry=Date.now()-1000;});await opener(expired).click();await expired.getByText('The keyword is unavailable or expired.',{exact:false}).waitFor();assert.equal(await expired.getByRole('button',{name:'Copy private keyword'}).count(),0);assert.equal(await expired.getByText('WW OWNER INR1 TEST '+'a'.repeat(32),{exact:true}).count(),0);await expired.close();
 const a=await open(390);await opener(a).click();await a.getByLabel('Your own mobile (10 digits)').fill('9876541234');await a.evaluate(()=>window.__pilotHold=true);await a.getByRole('button',{name:'Arm one real ₹1 test',exact:true}).click();await a.waitForFunction(()=>typeof window.__releasePilot==='function');await a.evaluate(()=>{window.__switch(false);window.__releasePilot();});await opener(a).waitFor({state:'detached'});await a.waitForFunction(()=>window.__pilotArms===1);assert.equal((await calls(a)).filter(x=>x.action==='arm').length,1);
 await a.evaluate(()=>window.__switch(true,'fixture-owner'));await a.getByText('Advanced settings and drafts',{exact:true}).click();await opener(a).click();await a.getByRole('button',{name:'Copy private keyword',exact:true}).waitFor();assert.equal((await calls(a)).filter(x=>x.action==='arm').length,1);assert.equal(await a.evaluate(()=>sessionStorage.getItem('ww-owner-inr1-pilot-pending-v1:fixture-owner')),null);await a.close();console.log('Super Admin only, owner denied, disabled, expired and account-switch status-only recovery PASS');
}finally{await browser?.close();await vite.close();}
