import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.OWNER_ONE_BROWSER_PORT||5241);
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
 if(name==='manageWhatsAppOwnerPaymentLinkVerification'){
  if(!w.__owner)throw denied();
  const reference='wwt_'+ 'a'.repeat(30), reviewToken='b'.repeat(64);
  if(payload.action==='status')return {data:{state:w.__oneState,notSale:true,orderCollectionEnabled:false,...(w.__oneState==='not_created'?{}:{reference,amountPaise:100,currency:'INR'})}};
  if(payload.action==='review'){if(w.__oneHoldReview){await new Promise(r=>w.__releaseOneReview=r);}if(w.__oneBlocked)throw Object.assign(Error('off'),{code:'functions/failed-precondition'});return {data:{state:'review',reference,reviewToken,amountPaise:100,currency:'INR',ownerPhoneLast4:'1234',realPayment:true,notSale:true,orderCollectionEnabled:false}};}
  if(payload.action!=='create'||payload.confirmed!==true||payload.reviewToken!==reviewToken||Object.keys(payload).length!==3)throw Error('Unexpected create payload');
  if(w.__oneHoldCreate)await new Promise(r=>w.__releaseOneCreate=r);
  if(w.__oneState==='not_created'){w.__onePost++;w.__oneState='link_created';}
  if(w.__oneLost){w.__oneLost=false;throw Error('Synthetic lost response');}
  return {data:{state:w.__oneState,reference,notSale:true,...(w.__oneState==='link_created'?{url:w.__oneInvalidUrl?'https://rzp.io/i/synthetic?redirect=evil':'https://rzp.io/i/synthetic'}:{})}};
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
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-owner-one-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture')});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner'}},functions={},db={},app=null;`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,owner=true){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner})=>{window.__calls=[];window.__oneState='not_created';window.__onePost=0;window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};},{copy,prefill,owner});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('heading',{name:'Saved workflows'}).waitFor();return p;
 }
 const calls=p=>p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOwnerPaymentLinkVerification').map(x=>x.payload));
 const opener=p=>p.getByRole('button',{name:/Owner payment verification/});
 for(const width of [320,390,768,1280]){
  const p=await open(width);await opener(p).waitFor();assert.equal((await calls(p)).length,0);
  await opener(p).click();await p.getByRole('button',{name:'Review ₹1 test',exact:true}).waitFor();assert.deepEqual(await calls(p),[{action:'status'}]);
  await p.getByRole('button',{name:'Review ₹1 test',exact:true}).click();await p.getByText('Verified WhatsApp ···· 1234',{exact:true}).waitFor();
  assert.equal((await calls(p)).filter(x=>x.action==='create').length,0);
  if(width===320)await p.evaluate(()=>window.__oneLost=true);
  if(width===768)await p.evaluate(()=>window.__oneInvalidUrl=true);
  await p.getByRole('button',{name:'Confirm and create one ₹1 link',exact:true}).click();
  if(width===320||width===768){await p.getByRole('button',{name:'Recover same request',exact:true}).waitFor();assert.equal(await p.getByRole('link',{name:'Open secure Razorpay link'}).count(),0);await p.evaluate(()=>window.__oneInvalidUrl=false);await p.getByRole('button',{name:'Recover same request',exact:true}).click();}
  const external=p.getByRole('link',{name:'Open secure Razorpay link'});await external.waitFor();assert.equal(await external.getAttribute('href'),'https://rzp.io/i/synthetic');assert.equal(await external.getAttribute('rel'),'noopener noreferrer');
  const sent=(await calls(p)).filter(x=>x.action==='create');assert.equal(sent.length,width===320||width===768?2:1);assert.equal(await p.evaluate(()=>window.__onePost),1);assert.deepEqual(sent[0],{action:'create',confirmed:true,reviewToken:'b'.repeat(64)});if(sent.length===2)assert.deepEqual(sent[0],sent[1]);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await p.getByText('₹1 payment verified',{exact:true}).count(),0);
  await p.evaluate(()=>window.__oneState='verified_capture');await p.getByRole('button',{name:'Check payment status',exact:true}).click();await p.getByText('₹1 payment verified',{exact:true}).waitFor();assert.equal(await p.getByRole('link',{name:'Open secure Razorpay link'}).count(),0);assert.equal(await p.evaluate(()=>sessionStorage.getItem('ww-owner-inr1-pending-v1:fixture-owner')),null);await p.close();console.log('Owner one real INR1 responsive, exact amount, explicit creation, no auto sends, safe recovery PASS '+width);
 }
 const denied=await open(390,false);assert.equal(await opener(denied).count(),0);assert.equal((await calls(denied)).length,0);await denied.close();
 const b=await open(390);await opener(b).click();await b.getByRole('button',{name:'Review ₹1 test',exact:true}).waitFor();await b.evaluate(()=>window.__oneBlocked=true);await b.getByRole('button',{name:'Review ₹1 test',exact:true}).click();await b.getByRole('alert').filter({hasText:'Verification is not enabled'}).waitFor();assert.equal((await calls(b)).filter(x=>x.action==='create').length,0);await b.close();
 const p=await open(390);await opener(p).click();await p.getByRole('button',{name:'Review ₹1 test',exact:true}).waitFor();await p.evaluate(()=>window.__oneHoldReview=true);await p.getByRole('button',{name:'Review ₹1 test',exact:true}).click();await p.waitForFunction(()=>typeof window.__releaseOneReview==='function');await p.evaluate(()=>{window.__switch(false);window.__releaseOneReview();});await opener(p).waitFor({state:'detached'});assert.equal((await calls(p)).filter(x=>x.action==='create').length,0);await p.close();
 const a=await open(390);await opener(a).click();await a.getByRole('button',{name:'Review ₹1 test',exact:true}).click();await a.getByRole('button',{name:'Confirm and create one ₹1 link',exact:true}).waitFor();await a.evaluate(()=>window.__oneHoldCreate=true);await a.getByRole('button',{name:'Confirm and create one ₹1 link',exact:true}).click();await a.waitForFunction(()=>typeof window.__releaseOneCreate==='function');await a.evaluate(()=>{window.__switch(false);window.__releaseOneCreate();});await opener(a).waitFor({state:'detached'});await a.waitForFunction(()=>window.__onePost===1);assert.equal((await calls(a)).filter(x=>x.action==='create').length,1);
 await a.evaluate(()=>window.__switch(true,'fixture-owner'));await opener(a).click();await a.getByRole('button',{name:'Recover same request',exact:true}).waitFor();assert.equal((await calls(a)).filter(x=>x.action==='create').length,1);await a.evaluate(()=>window.__oneHoldCreate=false);await a.getByRole('button',{name:'Recover same request',exact:true}).click();await a.getByRole('link',{name:'Open secure Razorpay link'}).waitFor();assert.equal(await a.evaluate(()=>window.__onePost),1);const sent=(await calls(a)).filter(x=>x.action==='create');assert.deepEqual(sent[0],sent[1]);await a.close();console.log('Owner denied, hard-off, delayed review and account switch exact recovery PASS');
}finally{await browser?.close();await vite.close();}
