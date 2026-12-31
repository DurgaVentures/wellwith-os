import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.ORDER_LIFECYCLE_CANVAS_BROWSER_PORT||5269);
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
 if(name==='manageAutomationWorkflowDrafts'){if(!w.__owner)throw denied();if(payload.action==='list')return {data:{workflows:w.__phaseDraft?[{id:w.__phaseDraft.workflowId,name:w.__phaseDraft.graph.name,draftRevision:1,activationState:'off'}]:[]}};if(payload.action==='save'){w.__phaseDraft=payload;return {data:{id:payload.workflowId,draftRevision:payload.expectedRevision+1,executionEnabled:false}};}if(payload.action==='get')return {data:{id:payload.workflowId,draftRevision:1,graph:w.__phaseDraft.graph,executionEnabled:false}};throw Error('Unexpected phase1 action');}
 if(name==='manageWhatsAppOrderServiceActivation'){
  if(!w.__owner)throw denied();
  const saved=w.__phaseDraft; if(!saved||payload.workflowId!==saved.workflowId)throw Error('No exact saved lifecycle');
  w.__canvasState??={canvasActive:false,legacyEnabled:false,generation:0,mappingVersion:1,activeRevision:null};
  if(payload.action==='canvasStatus')return {data:w.__canvasState};
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(saved.graph))),digest=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
  if(payload.action==='canvasReview'){if(payload.expectedRevision!==1||payload.expectedDigest!==digest||w.__canvasState.canvasActive)throw Error('Wrong review');return {data:{...w.__canvasState,draftRevision:1,graphDigest:digest,reviewToken:'c'.repeat(64),reviewedAtMs:123456789}};}
  if(payload.action==='canvasEnable'){if(payload.confirmed!==true||payload.expectedRevision!==1||payload.expectedDigest!==digest||payload.expectedGeneration!==w.__canvasState.generation||payload.expectedVersion!==1||payload.reviewToken!=='c'.repeat(64)||payload.reviewedAtMs!==123456789)throw Error('Wrong activation');w.__canvasState={...w.__canvasState,canvasActive:true,generation:w.__canvasState.generation+1,activeRevision:1};return {data:w.__canvasState};}
  if(payload.action==='canvasPause'){if(payload.confirmed!==true||payload.expectedGeneration!==w.__canvasState.generation||!w.__canvasState.canvasActive)throw Error('Wrong pause');w.__canvasState={...w.__canvasState,canvasActive:false,generation:w.__canvasState.generation+1,activeRevision:null};return {data:w.__canvasState};}
  throw Error('Unexpected lifecycle action');
 }
 if(name==='manageWhatsAppLinearOwnerPilot'){
  if(!w.__owner||!w.__superAdmin)throw denied();
  w.__ownerKeyword??={state:'not_armed',version:w.__linear?.version??1,executionScope:'one_verified_owner',expiresAtMs:null,ownerPhoneLast4:null};w.__ownerKeywordReceipts??={};
  const common={...w.__ownerKeyword,runtimeReleaseEnabled:w.__ownerKeywordRelease===true};
  if(payload.action==='status')return {data:common};
  if(w.__ownerKeywordReceipts[payload.requestId])return {data:{...w.__ownerKeywordReceipts[payload.requestId],replayed:true}};
  if(!w.__ownerKeywordRelease||payload.expectedVersion!==w.__linear.version)throw Object.assign(Error('Not ready'),{code:'functions/failed-precondition'});
  let result;
  if(payload.action==='review')result={...common,state:'review',reviewToken:'e'.repeat(64),expiresAtMs:Date.now()+300000,ownerPhoneLast4:'0001',definition:w.__workflowList.find(x=>x.id===w.__linear.draftId).definition};
  else if(payload.action==='commit'&&payload.reviewToken==='e'.repeat(64)&&payload.confirmed===true){result={...common,state:'armed',expiresAtMs:Date.now()+900000,ownerPhoneLast4:'0001'};w.__ownerKeyword=result;}
  else if(payload.action==='pause'){result={...common,state:'paused'};w.__ownerKeyword=result;}
  else throw Error('Unexpected owner keyword action');
  w.__ownerKeywordReceipts[payload.requestId]=result;if(w.__ownerKeywordLost){w.__ownerKeywordLost=false;throw Error('Synthetic lost owner test response');}return {data:result};
 }
 if(name==='manageWhatsAppLinearWorkflow'){
  if(!w.__owner)throw denied();
  w.__linear??={state:'unpublished',version:0,epoch:0,draftId:null,draftRevision:null,executionEnabled:false,activationRequired:true};w.__linearReceipts??={};
  if(payload.action==='status')return {data:w.__linear};
  if(w.__linearReceipts[payload.requestId])return {data:{...w.__linearReceipts[payload.requestId],replayed:true}};
  if(payload.expectedVersion!==w.__linear.version)throw Object.assign(Error('Changed'),{code:'functions/failed-precondition'});
  let result;
  if(payload.action==='review'){w.__linearReviewed={draftId:payload.draftId,draftRevision:payload.draftRevision};result={...w.__linear,reviewToken:'d'.repeat(64),expiresAtMs:Date.now()+300000,reviewedDraftId:payload.draftId,reviewedDraftRevision:payload.draftRevision};}
  else if(payload.action==='publish'&&payload.reviewToken==='d'.repeat(64)&&payload.confirmedServiceReply===true){result={...w.__linear,...w.__linearReviewed,state:'published_configuration',version:w.__linear.version+1,epoch:w.__linear.epoch+1};w.__linear=result;}
  else if(payload.action==='pause'){result={...w.__linear,state:'paused',epoch:w.__linear.epoch+1};w.__linear=result;}
  else throw Error('Unexpected linear publication action');
  w.__linearReceipts[payload.requestId]=result;if(w.__linearLost){w.__linearLost=false;throw Error('Synthetic lost response');}return {data:result};
 }
 if(name==='manageWhatsAppWorkflowDrafts'){
  if(!w.__owner)throw denied();
  if(payload.action==='list')return {data:{drafts:w.__workflowList||[],hasMore:false}};
  if(payload.action==='simulate')return {data:{simulation:true,matched:true,conditionMet:true,executed:false,actions:payload.definition.steps.map(s=>({...s,result:'preview',reason:''}))}};
  if(payload.action==='save'){if(w.__holdSave)await new Promise(r=>w.__releaseSave=r);return {data:{id:payload.id,revision:payload.revision+1,status:'draft',executionEnabled:false}};}
  throw Error('Unexpected workflow action');
 }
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
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-order-lifecycle-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame whatsapp-focus"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture')});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid,getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner',getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})}},db={},app=null;export let functions={};window.__setWorkflowFunctionsAvailable=available=>{functions=available?{}:null;};`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,owner=true,superAdmin=owner){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner,superAdmin})=>{window.__calls=[];window.__superAdmin=superAdmin;window.__pilotState='not_armed';window.__pilotVerify='not_created';window.__pilotExpiry=Date.now()+1800000;window.__pilotArms=0;window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};},{copy,prefill,owner,superAdmin});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  if(owner)await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();else await p.getByText('Owner or super administrator access required.',{exact:true}).waitFor();return p;
 }

 for(const width of [390,1280]){
  const p=await open(width);p.on('dialog',d=>d.accept());
  await p.getByRole('button',{name:'＋ Order status workflow',exact:true}).click();
  const dialog=p.getByRole('dialog',{name:'Visual workflow studio'});await dialog.waitFor();
  const controls=dialog.getByRole('region',{name:'Order lifecycle controls'});await controls.waitFor();
  assert.equal(await dialog.getByRole('button',{name:'Publish',exact:true}).count(),0);
  assert.equal(await controls.getByRole('button',{name:'Review saved workflow'}).isDisabled(),true);
  await dialog.getByRole('button',{name:'Save draft',exact:true}).click();await dialog.getByText('Draft saved. No activation or publication.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__phaseDraft.graph.nodes.length),7);assert.equal(await p.evaluate(()=>window.__phaseDraft.graph.edges.length),10);
  assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceActivation').length),0);
  await controls.getByRole('button',{name:'Check runtime'}).click();await controls.getByRole('button',{name:'Review saved workflow'}).click();
  await controls.getByRole('button',{name:'Activate future updates'}).waitFor();assert.equal(await p.evaluate(()=>window.__canvasState.canvasActive),false);
  await controls.getByRole('button',{name:'Activate future updates'}).click();await controls.getByRole('button',{name:'Pause order updates'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__canvasState.canvasActive),true);assert.ok(await dialog.getByText('Order updates active · Draft v1',{exact:true}).isVisible());
  await controls.getByRole('button',{name:'Pause order updates'}).click();await controls.getByRole('button',{name:'Review saved workflow'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__canvasState.canvasActive),false);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.deepEqual(await p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceActivation').map(x=>x.payload.action)),['canvasStatus','canvasReview','canvasEnable','canvasPause']);
  await p.close();console.log('Exact lifecycle canvas owner controls no automatic mutation, review/activate/pause PASS '+width);
 }
}finally{await browser?.close();await vite.close();}
