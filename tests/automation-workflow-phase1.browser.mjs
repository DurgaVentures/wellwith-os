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
 if(name==='manageAutomationWorkflowDrafts'){if(!w.__owner)throw denied();if(payload.action==='list')return {data:{businessBindings:w.__businessBound?[w.__businessBound]:[],workflows:w.__phaseDraft?[{id:w.__phaseDraft.workflowId,name:w.__phaseDraft.graph.name,draftRevision:1,activationState:'off'}]:[]}};if(payload.action==='save'){w.__phaseDraft=payload;return {data:{id:payload.workflowId,draftRevision:payload.expectedRevision+1,executionEnabled:false}};}if(payload.action==='get')return {data:{id:payload.workflowId,draftRevision:1,graph:w.__phaseDraft.graph,executionEnabled:false}};if(payload.action==='reviewPublication')return {data:{id:payload.workflowId,draftRevision:1,digest:'a'.repeat(64),publicationVersion:0,capability:'visual_business_events_v1',issues:[],executionEnabled:false}};if(payload.action==='publish'){if(payload.expectedCapability!=='visual_business_events_v1')throw Error('Wrong business capability');w.__businessPublished=true;return {data:{id:payload.workflowId,draftRevision:1,publicationVersion:1,executionEnabled:false}};}if(payload.action==='businessRouteStatus')return {data:{kind:payload.kind,mode:w.__businessBound===payload.kind?'visual':'legacy',generation:w.__businessBound===payload.kind?1:0,cutoverReady:true,boundReady:w.__businessBound===payload.kind,boundHere:w.__businessBound===payload.kind,boundVersion:w.__businessBound===payload.kind?1:null,transportEnabled:false,publicationVersion:1,digest:'a'.repeat(64),firstCutoverEquivalent:true}};if(payload.action==='activateBusinessWorkflow'){if(!payload.confirmed||!w.__businessPublished)throw Error('Unreviewed cutover');w.__businessBound=payload.kind;return {data:{kind:payload.kind,mode:'visual',generation:1,cutoverReady:true,boundHere:true,boundVersion:1,transportEnabled:false,publicationVersion:1,digest:'a'.repeat(64),firstCutoverEquivalent:true}};}throw Error('Unexpected phase1 action');}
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
 if(name==='manageWhatsAppInvoiceDelivery'){
  if(!w.__owner)throw denied();
  w.__managedInvoice??={enabled:true,version:4,intakeEnabled:true,template:{templateId:'123456',name:'wellwith_invoice_document',language:'en',body:'Synthetic invoice'}};
  if(payload.action==='configuration'&&payload.input===null)return {data:w.__managedInvoice};
  if(payload.action==='configure'&&payload.input?.enabled===false&&payload.input.expectedVersion===w.__managedInvoice.version&&payload.input.confirmed===true){w.__managedInvoice={...w.__managedInvoice,enabled:false,version:5};return {data:w.__managedInvoice};}
  throw Error('Unexpected managed invoice action');
 }
 if(name==='manageWhatsAppOrderServiceMapping'){
  if(!w.__owner)throw denied();
  if(payload.action==='canvasNoticeDetails')return {data:{rows:[['confirmation','received'],['packing','ready_to_pack'],['packed','packed'],['dispatched','dispatched'],['delivered','delivered']].map(([stage,key])=>({stage,name:'wellwith_order_'+key+'_notice_v1',state:stage==='confirmation'?'review_required':'matched',providerStatus:stage==='confirmation'?'PENDING':'APPROVED',body:'Synthetic static notice'}))}};
  if(payload.action==='canvasCandidates')return {data:{stage:payload.stage,version:3,automationEnabled:false,editable:true,candidates:[{templateId:'123456',name:'synthetic_compatible_template',body:'Synthetic body {{1}}',language:'en',variables:['Order reference'],componentDigest:'a'.repeat(64)}]}};
  if(payload.action==='canvasSelect'){w.__canvasSelection=payload;return {data:{saved:true,version:payload.expectedVersion+1,automationEnabled:false}};}
  if(payload.action==='canvasDetails')return {data:{version:3,automationEnabled:false,rows:[['confirmation','Payment received','wellwith_order_received_v1'],['packing','Ready to pack','wellwith_order_ready_to_pack_v1'],['packed','Packed','wellwith_order_packed_v1'],['dispatched','Dispatched','wellwith_order_dispatched_v2'],['delivered','Delivered','wellwith_order_delivered_v1']].map(([stage,label,name])=>({stage,label,expectedName:name,state:'saved_verified',name:w.__canvasSelection?.stage===stage?'synthetic_compatible_template':name,language:'en',category:'UTILITY',body:w.__canvasSelection?.stage===stage?'Synthetic body {{1}}':'Synthetic verified text for '+stage,verifiedAtMs:Date.now()}))}};
  if(payload.action!=='status')throw denied();
  return {data:{version:3,automationEnabled:false,mappingEnabled:false,configuredStages:[]}};
 }
 if(name==='manageCrmAutomation'){
  if(!w.__owner)throw denied();
  if(payload.action==='status')return {data:{version:2,ready:true,productReorderPolicy:'product_master',featureAvailability:{roundRobinWorkload:true,reorder:true,stale:false,overdue:false},schedulerHold:'Scheduler release unverified',roundRobinWorkloadEnabled:false,staleEnabled:false,overdueEnabled:false,reorderEnabled:true,staleSlaMinutes:30,reorderDays:28,eligibleProductIds:[],products:[]}};
  if(payload.action==='callerRosterStatus')return {data:{featureReady:true,version:2,roster:{kind:'legacy'},candidates:[]}};
  throw Error('Unexpected CRM automation action');
 }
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
 for(const width of [320,390,768,1280]){
  const p=await open(width);const launch=p.getByRole('button',{name:'＋ New visual workflow',exact:true});const draftList=p.getByRole('region',{name:'Visual workflow drafts'});await draftList.getByText('No workflow drafts yet. Create a new workflow to start with a blank board.',{exact:true}).waitFor();assert.equal(await p.getByText('Advanced settings and drafts',{exact:true}).count(),0);assert.equal(await p.locator('.wa-wf-draft-row,.wa-wf-home-grid,.wa-wf-owner-tools').count(),0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppWorkflowDrafts').length),0);await launch.click();
  const dialog=p.getByRole('dialog',{name:'Visual workflow studio'});await dialog.waitFor();await dialog.getByText('Blank board · add a trigger from the toolbox',{exact:true}).waitFor();const box=await dialog.boundingBox();assert.ok(box&&box.width>=width-1&&box.height>=843&&Math.abs(box.x)<=1&&Math.abs(box.y)<=1,'Full-screen dialog bounds: '+JSON.stringify({width,box}));
  assert.equal(await dialog.getByRole('button',{name:'Publish',exact:true}).isDisabled(),true);
  const workspace=dialog.locator('.automation-workspace'),canvas=dialog.getByRole('region',{name:'Pan and zoom workflow canvas'}),toolbox=dialog.getByRole('complementary',{name:'Workflow toolbox'});const blank=await canvas.boundingBox(),ws=await workspace.boundingBox(),tb=await toolbox.boundingBox();assert.ok(blank&&ws&&tb);assert.equal(await dialog.getByRole('complementary',{name:'Node inspector'}).count(),0);if(width>900)assert.ok(Math.abs(ws.width-blank.width-tb.width)<=12,'Blank canvas claims remaining desktop width: '+JSON.stringify({blank,ws,tb}));else assert.ok(Math.abs(ws.width-blank.width)<=2,'Mobile full width');
  await dialog.getByLabel('Flow name').fill('Synthetic visual draft');
  const tools=dialog.getByRole('complementary',{name:'Workflow toolbox'});await tools.getByRole('button',{name:/Incoming WhatsApp/}).click();await dialog.getByRole('complementary',{name:'Node inspector'}).waitFor();const inspector=await canvas.boundingBox();assert.ok(inspector);if(width>900)assert.ok(blank.width-inspector.width>=280,'Contextual inspector reclaims at least 280px');else assert.ok(Math.abs(blank.width-inspector.width)<=2,'Mobile inspector does not narrow canvas');
  const vp=dialog.locator('.svelte-flow__viewport');const initialViewport=await vp.evaluate(e=>getComputedStyle(e).transform);const zoomIn=dialog.getByRole('button',{name:'Zoom In',exact:true});await (await zoomIn.isEnabled()?zoomIn:dialog.getByRole('button',{name:'Zoom Out',exact:true})).click();await p.waitForTimeout(350);const beforeViewport=await vp.evaluate(e=>getComputedStyle(e).transform);assert.notEqual(beforeViewport,initialViewport,'Fixture zoom changes real viewport');await dialog.getByRole('button',{name:'Close node inspector',exact:true}).click();await dialog.getByRole('complementary',{name:'Node inspector'}).waitFor({state:'detached'});const afterViewport=await vp.evaluate(e=>getComputedStyle(e).transform);assert.equal(afterViewport,beforeViewport,'Closing inspector preserves canvas viewport');const expanded=await canvas.boundingBox();assert.ok(expanded&&Math.abs(expanded.width-blank.width)<=2,'Canvas restores blank width');console.log('Contextual canvas geometry PASS '+width+' px, blank='+blank.width+' inspector='+inspector.width+' expanded='+expanded.width);
  
  await tools.getByRole('button',{name:'＋ End',exact:true}).click();
  await dialog.getByRole('button',{name:'Validate',exact:true}).click();await dialog.getByText('Connect', {exact:false}).first().waitFor();
  await dialog.getByRole('button',{name:'Test Run',exact:true}).click();await dialog.getByText('Synthetic preview only. Nothing sent or executed.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts'&&c.payload.action!=='list').length),0);
  await dialog.getByRole('button',{name:'Save draft',exact:true}).click();await dialog.getByText('Draft saved. No activation or publication.',{exact:true}).waitFor();
  const record=await p.evaluate(()=>window.__phaseDraft);assert.equal(record.graph.nodes.length,2);assert.equal(record.graph.schemaVersion,1);assert.ok(record.graph.nodes.every(n=>Object.keys(n).sort().join(',')==='data,id,position,type'));assert.equal(record.expectedRevision,0);assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await dialog.getByRole('button',{name:'← Back',exact:true}).click();await launch.waitFor();await draftList.locator('.draft-row').filter({hasText:'Synthetic visual draft'}).click();await dialog.getByText('Saved draft loaded.',{exact:true}).waitFor();assert.equal(await dialog.getByLabel('Flow name').inputValue(),'Synthetic visual draft');assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppWorkflowDrafts').length),0);await dialog.getByRole('button',{name:'← Back',exact:true}).click();await p.close();console.log('Phase1 isolated new-draft landing, blank board, saved draft reopen, and synthetic preview PASS '+width);
 }
 // Existing system automation rows do not create graph drafts or invoke writes.
 for(const width of [320,390,768,1280]){
  const p=await open(width);const board=p.getByRole('region',{name:'Managed existing workflows'});
  await board.getByRole('button',{name:/Automatic POS invoice PDF/}).waitFor();
  const invoice=board.getByRole('button',{name:/Automatic POS invoice PDF/});
  await invoice.getByText('Status not checked',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>!['manageAutomationWorkflowDrafts','manageWhatsAppCrmLeadWorkflow'].includes(c.name)).length),0,'No unrelated requests on first draft landing');
  await board.getByRole('button',{name:'Refresh existing status',exact:true}).click();
  await invoice.getByText('Enabled',{exact:true}).waitFor();
  await board.getByRole('button',{name:/Stale lead reassignment/}).getByText('Held · scheduler unverified',{exact:true}).waitFor();
  await board.getByRole('button',{name:/Delivered order → reorder follow-up/}).getByText('Enabled',{exact:true}).waitFor();
  await board.getByRole('button',{name:/WhatsApp order status updates/}).getByText('Paused or not configured',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>!['status','configuration','list'].includes(c.payload.action)).length),0,'Opening inventory performs read-only status checks');
  await invoice.click();
  const inspector=board.getByRole('region',{name:'Managed workflow inspector'});
  const invoiceControls=inspector.getByRole('region',{name:'Automatic WhatsApp invoices'});
  await invoiceControls.getByRole('button',{name:'Pause automatic delivery',exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>!['status','configuration','list'].includes(c.payload.action)).length),0,'Opening exact editor sends nothing');
  if(width===390){
    await invoiceControls.getByRole('button',{name:'Pause automatic delivery',exact:true}).click();
    await invoiceControls.getByText('Paused',{exact:true}).waitFor();
    const writes=await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='configure'));
    assert.deepEqual(writes,[{name:'manageWhatsAppInvoiceDelivery',payload:{action:'configure',input:{enabled:false,confirmed:true,expectedVersion:4}}}]);
    await inspector.getByRole('button',{name:'Close',exact:true}).click();await board.getByRole('button',{name:'Refresh existing status',exact:true}).click();await invoice.getByText('Paused or not configured',{exact:true}).waitFor();
  }else await inspector.getByRole('button',{name:'Close',exact:true}).click();
  await board.getByRole('button',{name:/WhatsApp order status updates/}).click();
  const order=inspector.getByRole('region',{name:'Order update automation'});await order.getByRole('button',{name:'Check saved mapping',exact:true}).click();await order.getByText('Saved mapping · 0/5 stages',{exact:true}).waitFor();await inspector.getByRole('button',{name:'Close',exact:true}).click();
  await board.getByRole('button',{name:/Delivered order → reorder follow-up/}).click();
  await inspector.getByRole('region',{name:'CRM automation settings'}).getByRole('button',{name:'Save reviewed settings',exact:true}).waitFor();assert.equal(await inspector.getByText('Scheduler release unverified',{exact:true}).count(),1);await inspector.getByRole('button',{name:'Close',exact:true}).click();
  await board.getByRole('button',{name:/System services/}).click();await board.getByRole('button',{name:/Dispatch status sync/}).click();await inspector.getByText('Read-only inventory. No safe runtime editing adapter is available for this protected service yet.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'Managed workflow page fits viewport');
  await inspector.getByRole('button',{name:'Close',exact:true}).click();await board.getByRole('button',{name:/Incoming WhatsApp → CRM lead/}).click();
  await inspector.getByRole('button',{name:'Open existing workflow editor',exact:true}).click();const back=p.getByRole('button',{name:'← Back to Workflow Canvas',exact:true});await back.waitFor();await back.click();await board.waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts'&&c.payload.action!=='list').length),0,'Managed workflow controls do not write or duplicate a visual graph');
  await p.close();console.log('Canonical managed inventory and editors PASS '+width);
 }
 for(const width of [320,390,768,1280])for(const recipe of ['invoice PDF','order status']){
  const p=await open(width);await p.getByRole('button',{name:'Create '+recipe+' workflow',exact:true}).click();const d=p.getByRole('dialog',{name:'Visual workflow studio'});await d.waitFor();await d.locator('.svelte-flow__node').first().waitFor();assert.equal(await d.locator('.svelte-flow__node').count(),recipe==='invoice PDF'?3:7);
  if(recipe==='order status'){await d.getByRole('button',{name:'Show stage template overview'}).click();const stages=d.getByRole('region',{name:'Editable order-stage template branches'});await stages.getByText('wellwith_order_dispatched_v2',{exact:true}).waitFor();await stages.getByText('Meta approval pending',{exact:true}).waitFor();await stages.getByText('Declared contact: wellwith_order_dispatched_notice_v1',{exact:true}).waitFor();const card=stages.getByRole('article',{name:'Dispatched',exact:true});await card.getByRole('button',{name:'View approved text'}).click();await card.getByText('Synthetic verified text for dispatched',{exact:true}).waitFor();await card.getByRole('checkbox').uncheck();await card.getByText('Disabled in draft',{exact:true}).waitFor();await card.getByRole('checkbox').check();await d.getByRole('button',{name:'Hide stage template overview'}).click();const dispatchNode=d.locator('.svelte-flow__node').filter({hasText:'wellwith_order_dispatched_v2'});await dispatchNode.waitFor();await dispatchNode.click();const inspector=d.getByRole('complementary',{name:'Node inspector'});await inspector.getByRole('button',{name:'Choose approved template',exact:true}).click();await inspector.getByLabel('Compatible approved templates').selectOption('123456');await inspector.getByText('Synthetic body {{1}}',{exact:true}).waitFor();await inspector.getByText('Slot 1: Order reference',{exact:true}).waitFor();p.once('dialog',dialog=>dialog.accept());await inspector.getByRole('button',{name:'Use selected template',exact:true}).click();await inspector.getByText('Verified template selected. No message sent.',{exact:true}).waitFor();await d.locator('.svelte-flow__node').filter({hasText:'synthetic_compatible_template'}).waitFor();}
  await d.getByRole('button',{name:'Validate',exact:true}).click();await d.getByRole('button',{name:'Save draft',exact:true}).click();await d.getByText('Draft saved. No activation or publication.',{exact:true}).waitFor();const record=await p.evaluate(()=>window.__phaseDraft.graph);assert.equal(record.edges.length,recipe==='invoice PDF'?2:10);assert.equal(record.nodes.length,recipe==='invoice PDF'?3:7);assert.ok(record.nodes.some(n=>n.data.kind===(recipe==='invoice PDF'?'whatsapp.original_invoice_pdf':'whatsapp.order_service_stage_template')));if(recipe==='order status'){assert.equal(record.nodes.filter(n=>n.data.kind==='whatsapp.order_service_stage_template').length,5);assert.ok(record.nodes.filter(n=>n.data.kind==='whatsapp.order_service_stage_template').every(n=>n.data.config.enabled===true));}await d.getByRole('button',{name:'Publish',exact:true}).click();const review=d.getByRole('region',{name:'Configuration publication review'});await review.waitFor();await review.getByRole('button',{name:/Publish/}).click();await d.getByText(/Execution ownership unchanged/).waitFor();const migration=d.locator('details.business-cutover');await migration.locator('summary').click();await migration.getByRole('button',{name:'Refresh execution status'}).click();await migration.getByText('Existing automation owns future events',{exact:true}).waitFor();assert.equal(await migration.getByRole('button',{name:'Replace existing automation with Canvas'}).isDisabled(),true);await migration.getByLabel(/Use this exact published version/).check();await migration.getByRole('button',{name:'Replace existing automation with Canvas'}).click();await migration.getByText('This Canvas workflow owns future events',{exact:false}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='activateBusinessWorkflow').length),1);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppOrderServiceMapping'&&c.payload.action==='canvasSelect').length),recipe==='order status'?1:0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppInvoiceDelivery'||c.name==='manageWhatsAppOrderServiceMapping'&&!['canvasDetails','canvasNoticeDetails','canvasCandidates','canvasSelect'].includes(c.payload.action)).length),0);await d.getByRole('button',{name:'← Back',exact:true}).click();await d.waitFor({state:'hidden'});const old=p.getByRole('region',{name:'Managed existing workflows'}).getByRole('button',{name:recipe==='invoice PDF'?/Automatic POS invoice PDF/:/WhatsApp order status updates/});await old.waitFor({state:'hidden'});await p.close();console.log('Actual editable business graph, publish and explicit synthetic cutover PASS '+width+' '+recipe);
 }
 const deniedPage=await open(390,false,false);assert.equal(await deniedPage.getByRole('button',{name:'＋ New visual workflow',exact:true}).count(),0);assert.equal(await deniedPage.getByRole('region',{name:'Managed existing workflows'}).count(),0);assert.equal(await deniedPage.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts').length),0);await deniedPage.close();console.log('Non-owner authoring denied before any draft callable PASS');
}finally{await browser?.close();await vite.close();}
