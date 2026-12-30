import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WORKFLOW_GRAPH_BROWSER_PORT||5248);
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
 if(name==='manageAutomationWorkflowDrafts'&&payload.action==='list')return {data:{workflows:[]}};
 if(name==='manageWhatsAppGraphConfigurations'){
  if(!w.__owner)throw denied();
  w.__graphHeads??={};w.__graphReceipts??={};
  const empty={revision:0,publicationVersion:0,epoch:0,state:'draft',draft:null,publishedDraftDigest:null,executionEnabled:false,customerEnrollmentEnabled:false};
  if(payload.action==='list')return {data:{configurations:Object.entries(w.__graphHeads).map(([graphId,h])=>({graphId,name:h.draft.name,revision:h.revision,state:h.state,publicationVersion:h.publicationVersion})),hasMore:false,executionEnabled:false}};
  const h=w.__graphHeads[payload.graphId]??empty;
  if(payload.action==='status')return {data:h};
  if(w.__graphReceipts[payload.requestId])return {data:{...w.__graphReceipts[payload.requestId],replayed:true}};
  if(payload.expectedRevision!==h.revision)throw Object.assign(Error('Changed'),{code:'functions/failed-precondition'});
  let result;
  if(payload.action==='save'){result={...h,revision:h.revision+1,draft:payload.draft};w.__graphHeads[payload.graphId]=result;}
  else if(payload.action==='review')result={...h,reviewToken:'d'.repeat(64),expiresAtMs:Date.now()+300000,approvedTemplateCount:1};
  else if(payload.action==='publish'&&payload.reviewToken==='d'.repeat(64)&&payload.confirmed===true){result={...h,revision:h.revision+1,publicationVersion:h.publicationVersion+1,epoch:h.epoch+1,state:'published_configuration'};w.__graphHeads[payload.graphId]=result;}
  else if(payload.action==='pause'){result={...h,revision:h.revision+1,epoch:h.epoch+1,state:'paused'};w.__graphHeads[payload.graphId]=result;}
  else throw Error('Unexpected graph action');
  w.__graphReceipts[payload.requestId]=result;
  if(w.__graphLost){w.__graphLost=false;throw Error('Synthetic lost graph response');}
  return {data:result};
 }
 if(name==='manageWhatsAppWorkflowDrafts'){
  if(!w.__owner)throw denied();
  if(payload.action==='list')return {data:{drafts:w.__workflowList||[],hasMore:false}};
  if(payload.action==='simulate')return {data:{simulation:true,matched:true,conditionMet:true,executed:false,actions:payload.definition.steps.map(s=>({...s,result:'preview',reason:''}))}};
  if(payload.action==='save'){if(w.__holdSave)await new Promise(r=>w.__releaseSave=r);return {data:{id:payload.id,revision:payload.revision+1,status:'draft',executionEnabled:false}};}
  throw Error('Unexpected workflow action');
 }
 if(name==='manageWhatsAppCrmLeadWorkflow'&&payload.action==='status')return {data:{enabled:true,version:1,draftId:'synthetic-draft',draftRevision:1,routingMode:'legacy_default',canReviewIdentity:w.__owner,recent:[]}};
 if(name==='manageWhatsAppTemplates'&&payload.action==='list')return {data:{catalogueHasMore:true,templates:[
  {id:'1001',name:'demo_menu',language:'en',status:'APPROVED',category:'UTILITY',bodyVariableCount:0,buttonMetadataState:'available',workflowButtons:[{index:0,kind:'reply',label:'Order Now'},{index:1,kind:'external_url',label:'Website'},{index:2,kind:'reply',label:'Talk to team'},{index:3,kind:'phone',label:'Call'}]},
  {id:'1002',name:'demo_reply',language:'en',status:'APPROVED',category:'UTILITY',bodyVariableCount:1,buttonMetadataState:'none',workflowButtons:[]},
  {id:'1003',name:'unknown_buttons',language:'en',status:'APPROVED',category:'UTILITY',bodyVariableCount:0,buttonMetadataState:'unavailable',workflowButtons:[]},
  {id:'1004',name:'pending_menu',language:'en',status:'PENDING',category:'UTILITY',bodyVariableCount:0,buttonMetadataState:'available',workflowButtons:[{index:0,kind:'reply',label:'Never show'}]}
 ]}};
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
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-workflow-template-graph-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'ctwa-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0ctwa-fixture';},load(id){if(id==='\0ctwa-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame'+(window.__hubRoute?' whatsapp-focus':'')+'"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(window.__hubRoute?Hub:Workflows,{target:document.getElementById('fixture'),props:window.__hubRoute?{}:{legacyMode:true}});window.__switch=(owner,uid='other-owner')=>{window.__owner=owner;auth.currentUser={uid,getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/modules/whatsapp/templateSignal.ts'))return `export const watchTemplateSignal=()=>()=>{};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner',getIdTokenResult:async()=>({claims:{role:window.__superAdmin?'super_admin':'owner'}})}},db={},app=null;export let functions={};window.__setWorkflowFunctionsAvailable=available=>{functions=available?{}:null;};`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 async function open(width,owner=true,superAdmin=owner,hubRoute=false){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner,superAdmin,hubRoute})=>{window.__hubRoute=hubRoute;window.__calls=[];window.__superAdmin=superAdmin;window.__pilotState='not_armed';window.__pilotVerify='not_created';window.__pilotExpiry=Date.now()+1800000;window.__pilotArms=0;window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};},{copy,prefill,owner,superAdmin,hubRoute});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded',timeout:90000});
  if(hubRoute)await p.getByRole('button',{name:/Workflows Automation drafts/}).click();
  await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();if(!hubRoute)await p.getByText('Advanced settings and drafts',{exact:true}).click();return p;
 }
 const workspace=p=>p.getByRole('region',{name:'Template journey builder'}),openGraph=p=>p.getByRole('button',{name:/Build template journey/});
 async function add(g,kind){await g.getByLabel('Add node',{exact:false}).selectOption(kind);await g.getByRole('button',{name:'＋ Add node',exact:true}).click();}
 async function connect(g,from,port,to){await g.getByRole('button',{name:'Connect '+from+' '+port,exact:true}).click();await g.getByRole('button',{name:'Connect to '+to,exact:true}).click();}
 for(const width of [320,390,768,1280]){
  const p=await open(width),g=workspace(p);await openGraph(p).waitFor();
  assert.equal(await p.getByRole('button',{name:'＋ New visual workflow',exact:true}).count(),0);const home=await p.evaluate(()=>{const button=document.querySelector('.wa-wf-list-heading button').getBoundingClientRect(),graph=document.querySelector('.graph-open').getBoundingClientRect();return {newY:button.y,newHeight:button.height,graphY:graph.y};});assert.ok(home.newY<home.graphY&&home.newY<220&&home.newHeight>=44);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppTemplates').length),0);
  await openGraph(p).click();const source=g.getByLabel('Approved source template');await source.locator('option[value="1001|en"]').waitFor({state:'attached'});
  const board=await g.locator('.graph-scroll').boundingBox();assert.ok(board&&board.width>0);if(width===1280){assert.ok(board.width>=880);assert.ok(board.height>=330);}assert.equal(await g.getByRole('region',{name:'Graph configuration'}).count(),1);
  assert.equal(await source.locator('option[value="1004|en"]').count(),0);await source.selectOption('1003|en');await g.getByText('Button metadata is unavailable.',{exact:false}).waitFor();assert.equal(await g.getByRole('button',{name:/Connect source reply:/}).count(),0);
  await source.selectOption('1001|en');assert.equal(await g.getByRole('button',{name:'Connect source reply:0',exact:true}).count(),1);assert.equal(await g.getByRole('button',{name:'Connect source reply:2',exact:true}).count(),1);assert.equal(await g.getByRole('button',{name:'Connect source reply:1',exact:true}).count(),0);assert.equal(await g.getByRole('button',{name:'Connect source reply:3',exact:true}).count(),0);
  assert.equal(await g.getByText('Website',{exact:true}).count(),1);assert.equal(await g.getByText('Call',{exact:true}).count(),1);
  await g.getByLabel('Journey name').fill('Synthetic menu journey');await add(g,'condition');await add(g,'reply_text');await g.getByLabel('Reply text').fill('Hello {{name}}');await add(g,'handoff');await add(g,'end');
  if(width===1280){await g.getByRole('button',{name:'Connect source reply:0',exact:true}).dragTo(g.locator('.graph-node').nth(1).locator('.node-title'));}else await connect(g,'source','reply:0','n1');
  await connect(g,'source','reply:2','n3');await connect(g,'n1','true','n2');await connect(g,'n1','false','n3');await connect(g,'n1','else','n4');
  await connect(g,'n2','next','n1');await g.getByText('Connection rejected:',{exact:false}).waitFor();await connect(g,'n2','next','n4');
  await g.getByRole('button',{name:'Connect source reply:0',exact:true}).click();await g.getByText('This output is already connected.',{exact:false}).waitFor();
  const save=g.getByRole('button',{name:'Save draft',exact:true});await save.waitFor();assert(await save.isEnabled());if(width===390){const before=await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='save').length);await p.evaluate(()=>window.__setWorkflowFunctionsAvailable(false));await save.click();await g.getByText('Workflow service unavailable; nothing sent.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='save').length),before);assert.equal(await p.evaluate(()=>sessionStorage.getItem('ww-graph-config-pending-v1:fixture-owner')),null);await p.evaluate(()=>window.__setWorkflowFunctionsAvailable(true));}await save.click();await g.getByText('Server draft saved.',{exact:true}).waitFor();
  await g.getByText('Test with fake sample input',{exact:true}).click();await g.getByLabel('Reply branch planning').getByText('Preview only',{exact:true}).waitFor();await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('Preview: completed',{exact:true}).waitFor();await g.getByText('Reply preview: Hello Demo Customer',{exact:false}).waitFor();
  await g.getByLabel('Recorded consent',{exact:false}).selectOption('false');await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('Handoff preview:',{exact:false}).waitFor();
  await g.getByLabel('Recorded consent',{exact:false}).selectOption('null');await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('End of synthetic path.',{exact:false}).waitFor();
  await g.getByLabel('Sample STOP received').check();await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('Preview: stopped',{exact:true}).waitFor();
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));const stored=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('ww-workflow-local-graph-v1:fixture-owner')));assert.equal(stored.schemaVersion,1);assert.equal(stored.mode,'local-preview');assert.equal(stored.edges.length,6);assert(stored.template.buttons.every(b=>!Object.hasOwn(b,'payload')&&!Object.hasOwn(b,'url')));
  const external=await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate'||(c.payload.action==='save'&&c.name!=='manageWhatsAppGraphConfigurations')||c.payload.action==='simulate'));assert.deepEqual(external,[]);
  if(width===390){await g.getByRole('button',{name:'Review for publication',exact:true}).click();await g.getByText('Reviewed. Confirm configuration publication below.',{exact:true}).waitFor();p.once('dialog',d=>d.accept());await p.evaluate(()=>window.__graphLost=true);await g.getByRole('button',{name:'Publish configuration (runtime off)',exact:true}).click();await g.getByText('Outcome not verified.',{exact:false}).waitFor();const marker=await p.evaluate(()=>JSON.parse(sessionStorage.getItem('ww-graph-config-pending-v1:fixture-owner')));assert.equal(marker.input.action,'publish');const beforeSwitch=await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='publish').length);await p.evaluate(()=>window.__switch(true,'other-owner'));await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();await p.getByText('Advanced settings and drafts',{exact:true}).click();await openGraph(p).click();await g.getByRole('region',{name:'Graph configuration'}).waitFor();assert.equal(await g.getByRole('button',{name:'Retry exact request',exact:true}).count(),0);assert.equal(await g.getByLabel('Journey name').inputValue(),'New template journey');assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='publish').length),beforeSwitch);await g.getByLabel('Saved journeys').selectOption(marker.input.graphId);await g.getByRole('button',{name:'Open saved journey',exact:true}).click();await g.getByLabel('Journey name').waitFor();await g.getByText('Published configuration',{exact:true}).waitFor();assert.equal(await g.getByLabel('Journey name').inputValue(),'Synthetic menu journey');await p.evaluate(()=>window.__switch(true,'fixture-owner'));await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();await p.getByText('Advanced settings and drafts',{exact:true}).click();await openGraph(p).click();await g.getByRole('button',{name:'Retry exact request',exact:true}).click();await g.getByText('Configuration published. Live automation remains OFF.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='publish').every(c=>c.payload.requestId===JSON.parse(JSON.stringify(window.__calls.filter(c=>c.payload.action==='publish')[0].payload)).requestId)),true);p.once('dialog',d=>d.accept());await g.getByRole('button',{name:'Pause configuration',exact:true}).click();await g.getByText('Configuration paused.',{exact:true}).waitFor();console.log('Server publication/pause, exact lost-response retry, other-account isolation and saved journey readback PASS');await g.getByLabel('Journey name').fill('Unsaved local edit');await p.evaluate(id=>{window.__graphHeads[id].revision++;window.__graphHeads[id].draft={...window.__graphHeads[id].draft,name:'Other device revision'};},marker.input.graphId);await g.getByRole('button',{name:'Refresh status',exact:true}).click();await g.getByRole('button',{name:'Save draft',exact:true}).waitFor();const beforeReplace=await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='save').length);p.once('dialog',d=>d.dismiss());await g.getByRole('button',{name:'Save draft',exact:true}).click();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppGraphConfigurations'&&c.payload.action==='save').length),beforeReplace);console.log('Stale local edit cannot overwrite newer server draft without explicit review PASS');await p.evaluate(()=>window.__switch(true,'other-owner'));await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();await p.getByText('Advanced settings and drafts',{exact:true}).click();await openGraph(p).click();await g.getByLabel('Journey name').waitFor();assert.equal(await g.getByLabel('Journey name').inputValue(),'Synthetic menu journey');await p.evaluate(()=>window.__switch(true,'fixture-owner'));await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();await p.getByText('Advanced settings and drafts',{exact:true}).click();await openGraph(p).click();await g.getByLabel('Journey name').waitFor();assert.equal(await g.getByLabel('Journey name').inputValue(),'Synthetic menu journey');}
  await p.close();console.log('Template reply ports, branch/connect, cycle rejection, sample-only graph, local UID recovery PASS '+width);
 }
 const v=await open(390),g=workspace(v);await openGraph(v).click();await g.getByLabel('Approved source template').selectOption('1002|en');await g.getByText('This template has no quick-reply buttons.',{exact:false}).waitFor();await g.getByLabel('Approved source template').selectOption('1001|en');
 await add(g,'send_template');await g.getByLabel('Action template').selectOption('1002|en');await g.getByLabel('Body variable 1').selectOption('city');await add(g,'end');await connect(g,'source','reply:0','n1');await connect(g,'source','reply:2','n2');await connect(g,'n1','next','n2');await g.getByRole('button',{name:'Save draft',exact:true}).click();await g.getByText('Server draft saved.',{exact:true}).waitFor();const mapping=await v.evaluate(()=>JSON.parse(sessionStorage.getItem('ww-workflow-local-graph-v1:fixture-owner')).nodes[0].config.parameters);assert.deepEqual(mapping,[{slot:1,variable:'city'}]);await g.getByText('Test with fake sample input',{exact:true}).click();await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('Template preview: demo_reply (en);',{exact:false}).waitFor();await g.getByLabel('Recorded consent',{exact:false}).selectOption('false');await g.getByRole('button',{name:'Run graph preview',exact:true}).click();await g.getByText('Preview: held',{exact:true}).waitFor();await v.close();console.log('Exact template body variable mapping and consent-held preview PASS');
 const candidatePage=await open(390),candidate=workspace(candidatePage);await openGraph(candidatePage).click();await candidate.getByLabel('Approved source template').selectOption('1001|en');
 await add(candidate,'reply_text');await candidate.getByLabel('Reply text').fill('Thanks for asking.');await add(candidate,'add_tag');await candidate.getByLabel('Tag name',{exact:true}).fill('Product enquiry');await add(candidate,'end');
 await connect(candidate,'source','reply:0','n1');await connect(candidate,'source','reply:2','n3');await connect(candidate,'n1','next','n2');await connect(candidate,'n2','next','n3');await candidate.getByText('Test with fake sample input',{exact:true}).click();
 const planning=candidate.getByLabel('Reply branch planning');await planning.getByText('Static reply candidate',{exact:true}).waitFor();await planning.getByText('One text reply + one tag → End. No live automation is enabled.',{exact:true}).waitFor();await candidate.getByLabel('Sample reply button').selectOption('2');await planning.getByText('Preview only',{exact:true}).waitFor();await candidate.getByLabel('Sample reply button').selectOption('0');await planning.getByText('Static reply candidate',{exact:true}).waitFor();assert.equal(await candidatePage.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate'||c.payload.action==='simulate').length),0);assert(await candidatePage.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await candidatePage.close();console.log('Static reply branch candidate, exact index and no live action PASS');
 for(const width of [320,390,768,1280]){
  const p=await open(width,true,true,true);await p.locator('.wa-hub.workflow-page').waitFor();const layout=await p.locator('.wa-wf-workflows').boundingBox();assert.ok(layout);if(width===1280)assert.ok(layout.width>=1100);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await p.getByRole('button',{name:'＋ New visual workflow',exact:true}).waitFor();assert.equal(await p.getByText('Advanced settings and drafts',{exact:true}).count(),0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppWorkflowDrafts').length),0);await p.getByRole('button',{name:'Back to WhatsApp Hub'}).click();await p.getByRole('heading',{name:'WhatsApp Hub'}).waitFor();await p.getByRole('button',{name:/Configuration & templates/}).click();await p.getByRole('button',{name:/Open existing automation settings/}).click();await p.getByRole('heading',{name:'Automation settings',exact:true}).waitFor();await p.getByText('Advanced settings and drafts',{exact:true}).click();await openGraph(p).waitFor();assert.equal(await p.getByRole('button',{name:'＋ New visual workflow',exact:true}).count(),0);await p.getByRole('button',{name:'Back to WhatsApp configuration'}).click();await p.getByRole('heading',{name:'WhatsApp settings'}).waitFor();await p.getByRole('button',{name:'Back to WhatsApp Hub'}).click();await p.getByRole('heading',{name:'WhatsApp Hub'}).waitFor();assert.equal(await p.locator('.wa-hub.workflow-page').count(),0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='sendWhatsAppMessage'||c.name==='sendApprovedWhatsAppTemplate').length),0);await p.close();console.log('Actual WhatsApp Hub primary and existing automation settings routes PASS '+width);
 }
}finally{await browser?.close();await vite.close();}
