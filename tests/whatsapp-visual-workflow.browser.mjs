import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WORKFLOW_CANVAS_BROWSER_PORT||5246);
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
 if(name==='manageWhatsAppGreeting'){
  if(!w.__owner)throw denied();
  const original={body:'Synthetic welcome default',buttons:[{id:'ww_order_now',title:'Order Now'},{id:'ww_product_info',title:'Product Info'},{id:'ww_talk_team',title:'Talk to Us'}]};
  w.__greeting??={revision:0,publishedVersion:0,draft:original,active:original};
  const h=w.__greeting;
  if(payload.action==='status')return {data:h};
  if(payload.expectedRevision!==h.revision)throw Object.assign(Error('Draft changed.'),{code:'functions/failed-precondition'});
  if(payload.action==='save')w.__greeting={...h,revision:h.revision+1,draft:payload.draft};
  else if(payload.action==='publish'&&payload.confirmed===true)w.__greeting={...h,revision:h.revision+1,publishedVersion:h.publishedVersion+1,active:h.draft};
  else throw Error('Unexpected greeting action');
  return {data:w.__greeting};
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
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-workflow-canvas-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture')});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid,getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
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
  await p.getByRole('heading',{name:'Saved workflows'}).waitFor();return p;
 }
 const calls=p=>p.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppWorkflowDrafts').map(x=>x.payload));
 const graph=p=>p.getByRole('region',{name:'Visual workflow canvas'});
 for(const width of [320,390,768,1280]){
  const p=await open(width),g=p.getByRole('region',{name:'Welcome message setup'});
  await g.getByRole('button',{name:'Edit greeting'}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGreeting').length),0);
  await g.getByRole('button',{name:'Edit greeting'}).click();await g.getByLabel(/Greeting/).fill('Synthetic customer welcome');
  await g.getByLabel(/Button text/).first().fill('Buy here');
  await g.getByRole('button',{name:'Remove',exact:true}).nth(1).click();assert.equal(await g.getByLabel(/Button text/).count(),2);
  await g.locator('.preview').getByText('Buy here',{exact:true}).waitFor();
  assert.ok(await g.getByRole('button',{name:'Publish greeting',exact:true}).isDisabled());
  await g.getByRole('button',{name:'Save draft',exact:true}).click();await g.getByText('Draft saved. Live greeting unchanged.').waitFor();
  assert.equal(await p.evaluate(()=>window.__greeting.publishedVersion),0);
  assert.equal(await p.evaluate(()=>window.__greeting.active.body),'Synthetic welcome default');
  await g.getByRole('button',{name:'Publish greeting',exact:true}).click();await g.getByText('Published for future eligible incoming messages.').waitFor();
  assert.deepEqual(await p.evaluate(()=>window.__greeting.active),{body:'Synthetic customer welcome',buttons:[{id:'ww_order_now',title:'Buy here'},{id:'ww_talk_team',title:'Talk to Us'}]});
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGreeting'&&c.payload.action==='publish').length),1);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate').length),0);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Welcome editor overflow');
  await g.getByRole('button',{name:'Close editor'}).click();await p.evaluate(()=>window.__switch(false,'staff-only'));await p.getByText('Only owners and super administrators can manage workflows.',{exact:true}).waitFor();assert.equal(await g.count(),0);
  await p.close();console.log('Actual owner welcome draft/edit/publish and staff denial PASS '+width);
 }

 for(const width of [320,390,768,1280]){
  const p=await open(width);await p.getByRole('button',{name:'＋ New workflow',exact:true}).click();
  const canvas=graph(p);await canvas.waitFor();await p.getByLabel('Workflow name').fill('Synthetic visual workflow');
  const board=await canvas.locator('.canvas-scroll').boundingBox();assert.ok(board);if(width===1280){assert.ok(board.width>=900);const main=await p.locator('.wa-wf-editor-main').boundingBox(),side=await p.locator('.wa-wf-editor-side').boundingBox();assert.ok(main&&side&&Math.abs(main.y-side.y)<5&&side.x>=main.x+main.width);}if(width<=390)assert.ok(board.height<=180);
  await canvas.getByRole('button',{name:'Configure trigger',exact:true}).click();assert.equal(await p.locator('#workflow-config-trigger select').evaluate(el=>el===document.activeElement),true);
  await p.getByLabel('Reply text').fill('Sample reply');
  await canvas.getByRole('button',{name:'Add action node',exact:true}).click();await p.getByLabel('Tag name').first().fill('First tag');
  await canvas.getByRole('button',{name:'Add action node',exact:true}).click();await p.getByLabel('Tag name').nth(1).fill('Second tag');
  await canvas.getByRole('button',{name:'Move action 3 earlier',exact:true}).click();
  assert.equal(await p.getByLabel('Tag name').first().inputValue(),'Second tag');
  await canvas.getByRole('button',{name:'Connect first action',exact:true}).click();
  await canvas.getByRole('button',{name:'Connect to action 3',exact:true}).click();
  assert.equal(await p.getByLabel('Tag name').first().inputValue(),'First tag');
  await canvas.getByRole('button',{name:'Connect next action after 1',exact:true}).click();
  await canvas.getByRole('button',{name:'Connect to action 1',exact:true}).click();
  await canvas.getByText('An action cannot connect to itself.',{exact:true}).waitFor();
  if(width===1280){await canvas.locator('.action-node').nth(2).dragTo(canvas.locator('.action-node').first());assert.equal(await p.getByLabel('Tag name').first().inputValue(),'Second tag');await canvas.getByRole('button',{name:'Connect first action',exact:true}).dragTo(canvas.locator('.action-node').nth(2));assert.equal(await canvas.locator('.action-node').first().getByText('Reply with text',{exact:true}).count(),1);}
  await p.getByRole('button',{name:'Run simulation',exact:true}).click();await p.getByText('No action executed.',{exact:true}).waitFor();
  await p.getByRole('button',{name:'Save draft',exact:true}).click();await p.getByText('Draft saved. This draft is not active.',{exact:true}).waitFor();
  const ops=await calls(p),sim=ops.find(x=>x.action==='simulate'),save=ops.find(x=>x.action==='save');
  assert.deepEqual(sim.definition,save.definition);assert.deepEqual(Object.keys(save.definition).sort(),['name','requireConsent','steps','trigger']);assert(save.definition.steps.every(s=>Object.keys(s).sort().join(',')==='kind,language,value'));
  const expected=width===1280?['Sample reply','Second tag','First tag']:['First tag','Sample reply','Second tag'];assert.deepEqual(save.definition.steps.map(s=>s.value),expected);
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate').length),0);
  await p.close();console.log('Actual visual canvas edit, connect, reorder, exact linear save/simulation PASS '+width);
 }
 const crm=await open(390);await crm.getByRole('button',{name:/WhatsApp → CRM lead/}).click();await graph(crm).waitFor();assert(await graph(crm).getByRole('button',{name:'Add action node',exact:true}).isDisabled());assert(await graph(crm).getByRole('button',{name:'Connect first action',exact:true}).isDisabled());await crm.close();
 const active=await open(390);await active.addInitScript(()=>{window.__workflowList=[{id:'synthetic-draft',revision:1,status:'draft',definition:{name:'Active CRM demo',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]},updatedAt:''}];});await active.reload({waitUntil:'domcontentloaded'});await active.getByRole('button',{name:/Active CRM demo/}).click();await graph(active).waitFor();await graph(active).getByText('Locked',{exact:true}).waitFor();assert(await graph(active).getByRole('button',{name:'Add action node',exact:true}).isDisabled());assert(await active.getByRole('button',{name:'Save draft',exact:true}).isDisabled());await active.evaluate(()=>window.__switch(false,'unauthorized-user'));await active.getByText('Only owners and super administrators can manage workflows.',{exact:true}).waitFor();assert.equal(await graph(active).count(),0);assert.equal(await active.getByRole('button',{name:'Return to default assignment',exact:true}).count(),0);await active.close();
 const p=await open(390);await p.getByRole('button',{name:'＋ New workflow',exact:true}).click();await p.getByLabel('Workflow name').fill('Account-bound sample');await p.getByLabel('Reply text').fill('Synthetic draft');await p.evaluate(()=>window.__holdSave=true);await p.getByRole('button',{name:'Save draft',exact:true}).click();await p.waitForFunction(()=>typeof window.__releaseSave==='function');
 await p.evaluate(()=>{window.__switch(true,'other-owner');window.__releaseSave();});await p.getByRole('heading',{name:'Saved workflows'}).waitFor();assert.equal(await graph(p).count(),0);assert.equal((await calls(p)).filter(x=>x.action==='save').length,1);
 await p.evaluate(()=>{window.__holdSave=false;window.__switch(true,'fixture-owner');});await p.getByRole('button',{name:'Retry exact save',exact:true}).waitFor();assert.equal(await p.getByLabel('Workflow name').inputValue(),'Account-bound sample');await p.getByRole('button',{name:'Retry exact save',exact:true}).click();await p.getByText('Draft saved. This draft is not active.',{exact:true}).waitFor();const saves=(await calls(p)).filter(x=>x.action==='save');assert.equal(saves.length,2);assert.deepEqual(saves[0],saves[1]);await p.close();console.log('Fixed CRM recipe and UID-bound pending save recovery PASS');

 for(const width of [320,390,768,1280]){
  const q=await open(width);await q.addInitScript(()=>{window.__workflowList=[{id:'12345678-1234-4abc-8abc-123456789abc',revision:1,status:'draft',definition:{name:'Saved keyword demo',trigger:{kind:'keyword',match:'sea buckthorn',template:''},requireConsent:false,steps:[{kind:'reply_text',value:'Thanks for asking.',language:''},{kind:'add_tag',value:'Enquiry',language:''}]},updatedAt:''},{id:'22345678-1234-4abc-8abc-123456789abc',revision:1,status:'draft',definition:{name:'Consent required demo',trigger:{kind:'keyword',match:'hello',template:''},requireConsent:true,steps:[{kind:'reply_text',value:'Hello',language:''}]},updatedAt:''}];});
  await q.reload({waitUntil:'domcontentloaded'});await q.getByRole('button',{name:/Saved keyword demo/}).click();
  const panel=q.getByRole('region',{name:'Linear workflow publication'});if(width===390){await panel.getByRole('button',{name:'Review saved workflow',exact:true}).waitFor();const before=await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearWorkflow'&&c.payload.action==='review').length);await q.evaluate(()=>window.__setWorkflowFunctionsAvailable(false));await panel.getByRole('button',{name:'Review saved workflow',exact:true}).click();await panel.getByText('Workflow service unavailable; nothing sent.',{exact:true}).waitFor();assert.equal(await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearWorkflow'&&c.payload.action==='review').length),before);assert.equal(await q.evaluate(()=>sessionStorage.getItem('ww-linear-publication-v1:fixture-owner')),null);await q.evaluate(()=>window.__setWorkflowFunctionsAvailable(true));}await panel.getByRole('button',{name:'Review saved workflow',exact:true}).click();await panel.getByText('Saved workflow reviewed.',{exact:true}).waitFor();
  q.once('dialog',d=>d.accept());if(width===390)await q.evaluate(()=>window.__linearLost=true);
  await panel.getByRole('button',{name:'Publish configuration (does not activate)',exact:true}).click();
  if(width===390){await panel.getByText('Outcome not verified.',{exact:false}).waitFor();await q.evaluate(()=>window.__switch(true,'other-owner'));await q.getByRole('heading',{name:'Saved workflows'}).waitFor();await q.getByRole('button',{name:/Saved keyword demo/}).click();await panel.getByText('Published configuration',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Retry exact request',exact:true}).count(),0);await q.evaluate(()=>window.__switch(true,'fixture-owner'));await panel.getByRole('button',{name:'Retry exact request',exact:true}).waitFor();await panel.getByRole('button',{name:'Retry exact request',exact:true}).click();}
  await panel.getByText('Configuration published. No messages sent.',{exact:true}).waitFor();
  const own=panel.getByRole('region',{name:'Controlled owner keyword test'});await own.getByText('Runtime release unavailable. No automated reply will be sent.',{exact:true}).waitFor();assert.equal(await own.getByRole('button',{name:'Review owner-only test',exact:true}).count(),0);
  if(width===390){
   await q.evaluate(()=>window.__ownerKeywordRelease=true);await own.getByRole('button',{name:'Check status',exact:true}).click();await own.getByRole('button',{name:'Review owner-only test',exact:true}).click();await own.getByText('Verified owner phone ending 0001',{exact:true}).waitFor();
   const beforeArm=await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearOwnerPilot'&&c.payload.action==='commit').length);await q.evaluate(()=>window.__setWorkflowFunctionsAvailable(false));q.once('dialog',d=>d.accept());await own.getByRole('button',{name:'Arm owner keyword test',exact:true}).click();await own.getByText('Owner workflow service unavailable; nothing sent.',{exact:true}).waitFor();assert.equal(await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearOwnerPilot'&&c.payload.action==='commit').length),beforeArm);assert.equal(await q.evaluate(()=>sessionStorage.getItem('ww-linear-owner-test-v1:fixture-owner')),null);await q.evaluate(()=>window.__setWorkflowFunctionsAvailable(true));q.once('dialog',d=>d.accept());await q.evaluate(()=>window.__ownerKeywordLost=true);await own.getByRole('button',{name:'Arm owner keyword test',exact:true}).click();await own.getByText('Outcome not verified.',{exact:false}).waitFor();
   await own.getByRole('button',{name:'Retry exact owner test request',exact:true}).click();await own.getByText('Owner test armed.',{exact:false}).waitFor();await own.getByText('sea buckthorn',{exact:true}).waitFor();
   const ops=await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearOwnerPilot'&&c.payload.action==='commit').map(c=>c.payload));assert.equal(ops.length,2);assert.deepEqual(ops[0],ops[1]);
   q.once('dialog',d=>d.accept());await own.getByRole('button',{name:'Pause owner test',exact:true}).click();await own.getByText('Owner test paused.',{exact:true}).waitFor();
  }
  q.once('dialog',d=>d.accept());await panel.getByRole('button',{name:'Pause configuration',exact:true}).click();await panel.getByText('Configuration paused.',{exact:true}).waitFor();
  assert(await q.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await q.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate'||c.name==='manageWhatsAppWorkflowDrafts'&&c.payload.action==='save').length),0);
  if(width===390){const requests=await q.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppLinearWorkflow'&&c.payload.action==='publish').map(c=>c.payload));assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);}
  if(width===320){await q.reload({waitUntil:'domcontentloaded'});await q.getByRole('button',{name:/Consent required demo/}).click();await panel.getByRole('button',{name:'Review saved workflow',exact:true}).waitFor();assert(await panel.getByRole('button',{name:'Review saved workflow',exact:true}).isDisabled());await panel.getByText('Recorded service consent is not verified',{exact:false}).waitFor();}
  await q.close();console.log('Saved original keyword configuration publish/pause OFF, safe retry PASS '+width);
 }
}finally{await browser?.close();await vite.close();}
