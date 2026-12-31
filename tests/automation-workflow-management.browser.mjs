import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WORKFLOW_CANVAS_BROWSER_PORT||5247);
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
 if(name==='manageWhatsAppMedia'&&payload.action==='list')return {data:{media:[{id:'synthetic-video',name:'Sample video',mimeType:'video/mp4'},{id:'synthetic-pdf',name:'Sample PDF',mimeType:'application/pdf'}]}};
 if(name==='manageAutomationWorkflowDrafts'){if(!w.__owner)throw denied();w.__records??={};w.__draftReceipts??={};
  const row=w.__records[payload.workflowId];
  if(payload.action==='list')return {data:{workflows:Object.values(w.__records).map(x=>({id:x.id,name:x.graph.name,draftRevision:x.revision,activationState:x.activationState??'off',archived:x.archived===true,publicationVersion:x.publicationVersion??0,publishedDraftRevision:x.publishedDraftRevision??null,derivedFromWorkflowId:x.derivedFromWorkflowId,derivedFromPublicationVersion:x.derivedFromPublicationVersion}))}};
  if(!row&&!['save','saveFromActive'].includes(payload.action))throw denied();
  if(payload.action==='reviewPermanentDelete'){if(row.publicationVersion>0||row.activationState!=='off'&&row.activationState!==undefined)return {data:{eligible:false,reason:'published_or_active'}};return {data:{eligible:true,deletionAvailable:true,workflowId:row.id,expectedRevision:row.revision,expectedDigest:'d'.repeat(64),reviewToken:'e'.repeat(64),reviewedAtMs:12345,versions:row.revision,receipts:row.revision}};}
  if(payload.action==='deletePermanent'){if(payload.confirmed!==true||payload.expectedRevision!==row.revision||payload.expectedDigest!=='d'.repeat(64)||payload.reviewToken!=='e'.repeat(64)||payload.reviewedAtMs!==12345||row.publicationVersion>0)throw Error('Wrong delete proof');delete w.__records[row.id];return {data:{deleted:true,workflowId:row.id}};}
  if(payload.action==='getActiveCanvas'){if(row.activationState!=='customer_checkout_active')throw denied();return {data:{workflowId:row.id,publicationVersion:row.publicationVersion,sourceDraftRevision:row.publishedDraftRevision,activationEpoch:7,graphDigest:'a'.repeat(64),graph:row.graph,readOnly:true}};}
  if(payload.action==='get')return {data:{id:row.id,draftRevision:row.revision,graph:row.graph,archived:row.archived===true,publicationVersion:row.publicationVersion??0,publishedDraftRevision:row.publishedDraftRevision??null,executionEnabled:false}};
  if(payload.action==='runtimeStatus'||payload.action==='reviewActivation')return {data:{workflowId:row.id,publicationVersion:row.publicationVersion,publishedDraftRevision:row.publishedDraftRevision,publishedDigest:'a'.repeat(64),lineEpoch:0,storedState:'off',runtimeEnabled:false,activationAvailable:false,deactivationAvailable:false,reasons:['Live runtime release is OFF.','Verified owner-recipient provider proof required.']}};
  if(payload.action==='runLogs')return {data:{workflowId:row.id,rows:w.__sampleRuns??[],nextBeforeId:null,runtimeEnabled:false}};
  if(payload.action==='reviewPublication'){const video=row.graph.nodes.some(n=>n.data.config?.header?.kind==='video');const issues=w.__publicationBlocked?['Authoring-only action']:video&&w.__videoMissing?['Saved MP4 is unavailable or changed. Select a valid registered video.']:[];return {data:{id:row.id,draftRevision:row.revision,digest:'a'.repeat(64),publicationVersion:row.publicationVersion??0,capability:video?'visual_text_buttons_mp4_v2':'visual_text_buttons_v1',...(video&&!issues.length&&!w.__videoBadDigest?{runtimeDigest:'b'.repeat(64)}:{}),issues,executionEnabled:false}};}
  if(payload.action==='publish'){const video=row.graph.nodes.some(n=>n.data.config?.header?.kind==='video');if(video?payload.expectedRuntimeDigest!=='b'.repeat(64):Object.hasOwn(payload,'expectedRuntimeDigest'))throw Error('Invalid MP4 digest or v1 shape');if(payload.confirmed!==true||payload.expectedDigest!=='a'.repeat(64)||payload.expectedRevision!==row.revision)throw Error('Invalid fixture publication');if(w.__draftReceipts[payload.requestId])return {data:{...w.__draftReceipts[payload.requestId],replayed:true}};if(payload.expectedPublicationVersion!==(row.publicationVersion??0))throw Error('Version conflict');row.publicationVersion=(row.publicationVersion??0)+1;row.publishedDraftRevision=row.revision;const receipt={id:row.id,draftRevision:row.revision,publicationVersion:row.publicationVersion,executionEnabled:false};w.__draftReceipts[payload.requestId]=receipt;if(w.__lostPublicationResponse){w.__lostPublicationResponse=false;throw Error('Synthetic lost publication receipt');}return {data:receipt};}
  if(payload.action==='history')return {data:{id:row.id,draftRevision:row.revision,versions:row.versions.filter(v=>payload.beforeRevision===null||v.revision<payload.beforeRevision).map(v=>({revision:v.revision,createdAtMs:Date.now(),restoredFromRevision:v.restoredFromRevision??null})).reverse(),nextBeforeRevision:null,executionEnabled:false}};
  if(w.__draftReceipts[payload.requestId])return {data:{...w.__draftReceipts[payload.requestId],replayed:true}};
  if((row?.revision??0)!==payload.expectedRevision)throw Object.assign(Error('Changed'),{code:'functions/failed-precondition'});
  if(payload.action==='setArchived'){if((row.archived===true)!==payload.expectedArchived)throw Object.assign(Error('Changed'),{code:'functions/failed-precondition'});row.archived=payload.archived;const receipt={id:row.id,draftRevision:row.revision,archived:row.archived,executionEnabled:false};w.__draftReceipts[payload.requestId]=receipt;return {data:receipt};}
  if(!['save','saveFromActive','restore'].includes(payload.action))throw Error('Unexpected action');
  if(payload.action==='saveFromActive'){const source=w.__records[payload.sourceWorkflowId];if(!source||source.activationState!=='customer_checkout_active'||payload.sourceVersion!==source.publicationVersion||payload.sourceEpoch!==7||payload.sourceDigest!=='a'.repeat(64)||payload.expectedRevision!==0)throw Error('Wrong active lineage');}
  const graph=payload.action!=='restore'?payload.graph:row.versions.find(v=>v.revision===payload.sourceRevision).graph,revision=payload.expectedRevision+1,id=payload.workflowId;
  w.__records[id]={id,graph,revision,versions:[...(row?.versions??[]),{revision,graph,restoredFromRevision:payload.action==='restore'?payload.sourceRevision:null}],...(payload.action==='saveFromActive'?{derivedFromWorkflowId:payload.sourceWorkflowId,derivedFromPublicationVersion:payload.sourceVersion}:{})};
  const receipt={id,draftRevision:revision,executionEnabled:false};w.__draftReceipts[payload.requestId]=receipt;
  if(w.__lostManagementResponse){w.__lostManagementResponse=false;throw Error('Synthetic lost response');}return {data:receipt};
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
 async function open(width,owner=true,superAdmin=owner,seed=false){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
  await p.addInitScript(({copy,prefill,owner,superAdmin,seed})=>{window.__calls=[];if(seed){const row=(id,name,revision,publicationVersion,publishedDraftRevision,activationState='off',archived=false)=>({id,graph:{schemaVersion:1,name,nodes:[],edges:[]},revision,publicationVersion,publishedDraftRevision,activationState,archived,versions:[]});window.__records={active:row('active','Active checkout',4,4,4,'customer_checkout_active'),old:row('old','Retired CRM',1,1,1),fresh:row('fresh','New draft',1,0,null),edited:row('edited','Current edited draft',2,1,1),archived:row('archived','Archived draft',1,0,null,'off',true)};window.__records.active.graph.nodes=[{id:'t',type:'trigger',position:{x:0,y:0},data:{kind:'whatsapp.inbound',config:{match:'any',value:''}}},{id:'a',type:'action',position:{x:240,y:0},data:{kind:'whatsapp.reply_text',config:{body:'Synthetic active greeting'}}},{id:'end',type:'action',position:{x:480,y:0},data:{kind:'end',config:{}}}];window.__records.active.graph.edges=[{id:'e1',source:'t',sourceHandle:'next',target:'a',targetHandle:'in'},{id:'e2',source:'a',sourceHandle:'next',target:'end',targetHandle:'in'}];}window.__superAdmin=superAdmin;window.__pilotState='not_armed';window.__pilotVerify='not_created';window.__pilotExpiry=Date.now()+1800000;window.__pilotArms=0;window.__productReads=[];window.__owner=owner;window.__ready=false;window.__receipts={};window.__offerVersion=0;window.__offerReviewed=false;window.__offerReceipt=null;window.__status={paymentMode:'razorpay_link',enabled:false,version:0,adId:'',productId:'',sku:'',copy,prefill,buttons:['Order Now','Product Info','Talk to Us'],prepaidOnly:true,recent:[],recentRuns:[]};},{copy,prefill,owner,superAdmin,seed});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  if(owner)await p.getByRole('heading',{name:'Workflows',exact:true}).waitFor();else await p.getByText('Owner or super administrator access required.',{exact:true}).waitFor();return p;
 }
 for(const width of [390,1280]){
  const p=await open(width);const launch=p.getByRole('button',{name:'＋ New visual workflow',exact:true});await launch.click();const dialog=p.getByRole('dialog',{name:'Visual workflow studio'});await dialog.getByLabel('Flow name').fill('First draft');await dialog.getByRole('button',{name:'Save draft',exact:true}).click();await dialog.getByText('Draft saved. No activation or publication.',{exact:true}).waitFor();await dialog.getByRole('button',{name:'← Back',exact:true}).click();
  const list=p.getByRole('region',{name:'Visual workflow drafts'});await list.getByRole('button',{name:/Rename First draft/}).click();const panel=list.getByRole('region',{name:'Manage workflow draft'});await panel.getByLabel('Workflow name').fill('Renamed draft');await panel.getByRole('button',{name:'Save name',exact:true}).click();await list.getByText('Workflow renamed.',{exact:true}).waitFor();
  await list.getByRole('button',{name:/Duplicate Renamed draft/}).click();await panel.getByLabel('Workflow name').fill('Independent draft');await p.evaluate(()=>window.__lostManagementResponse=true);await panel.getByRole('button',{name:'Create duplicate draft',exact:true}).click();await panel.getByText('Result not verified. Retry the exact request; do not create another.',{exact:true}).waitFor();await panel.getByRole('button',{name:'Retry exact request',exact:true}).click();await list.getByText('Independent workflow draft created.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>Object.keys(window.__records).length),2);
  await list.getByRole('button',{name:/History Renamed draft/}).click();await panel.getByText('Current revision v2',{exact:true}).waitFor();await panel.getByRole('button',{name:'Restore v1',exact:true}).click();await panel.getByRole('button',{name:'Restore as new draft',exact:true}).click();await list.getByText('Previous version restored as a new draft.',{exact:true}).waitFor();await list.getByRole('button',{name:/History First draft/}).click();await panel.getByText('Current revision v3',{exact:true}).waitFor();await panel.getByText(/restored from v1/).waitFor();assert.equal(await p.evaluate(()=>Object.values(window.__records).find(r=>r.graph.name==='First draft').versions.length),3);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts'&&['publish','activate','delete'].includes(c.payload.action)).length),0);await panel.getByRole('button',{name:'Close draft management',exact:true}).click();await list.getByRole('button',{name:/Archive First draft/}).click();await panel.getByRole('button',{name:'Archive draft',exact:true}).click();await list.getByText('Workflow archived. Draft history retained.',{exact:true}).waitFor();await list.getByText('Archived workflows (1)',{exact:true}).click();await list.getByRole('button',{name:/Unarchive First draft/}).click();await panel.getByRole('button',{name:'Unarchive draft',exact:true}).click();await list.getByText('Workflow restored from archive.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>Object.values(window.__records).find(r=>r.graph.name==='First draft').versions.length),3);await p.evaluate(()=>{const id='30000000-0000-4000-8000-000000000001',graph={schemaVersion:1,name:'Publication sample',nodes:[{id:'t',type:'trigger',position:{x:0,y:0},data:{kind:'whatsapp.inbound',config:{match:'any',value:''}}},{id:'end',type:'action',position:{x:240,y:0},data:{kind:'end',config:{}}}],edges:[{id:'e',source:'t',sourceHandle:'next',target:'end',targetHandle:'in'}]};window.__records[id]={id,graph,revision:1,versions:[{revision:1,graph}]};});
  await launch.click();await dialog.getByLabel('Saved drafts').selectOption('30000000-0000-4000-8000-000000000001');await dialog.getByRole('button',{name:'Open',exact:true}).click();await dialog.getByText('Saved draft loaded.',{exact:true}).waitFor();await p.evaluate(()=>window.__publicationBlocked=true);
  await dialog.getByRole('button',{name:'Publish',exact:true}).click();const review=dialog.getByRole('region',{name:'Configuration publication review'});await review.getByText('Authoring-only action',{exact:true}).waitFor();assert.equal(await review.getByRole('button',{name:'Publish configuration (runtime OFF)',exact:true}).count(),0);await review.getByRole('button',{name:'Close publication review',exact:true}).click();
  await p.evaluate(()=>{window.__publicationBlocked=false;window.__lostPublicationResponse=true;});await dialog.getByRole('button',{name:'Publish',exact:true}).click();await review.getByText('Exact saved revision verified. Configuration v1 is ready.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='publish').length),0);
  await review.getByRole('button',{name:'Publish configuration (runtime OFF)',exact:true}).click();await review.getByText('Publication result not verified. Retry the exact request.',{exact:true}).waitFor();await review.getByRole('button',{name:'Retry exact publication',exact:true}).click();await dialog.getByText('Configuration v1 published. Runtime remains OFF; nothing sent.',{exact:true}).waitFor();assert.equal(await dialog.getByRole('button',{name:'Publish',exact:true}).isDisabled(),true);
  assert.equal(await p.evaluate(()=>{const calls=window.__calls.filter(c=>c.payload.action==='publish');return calls.length===2&&JSON.stringify(calls[0].payload)===JSON.stringify(calls[1].payload);}),true);
  await dialog.getByRole('button',{name:'← Back',exact:true}).click();const historyList=list.locator('details').filter({hasText:'Inactive configurations (1)'});await historyList.getByText('Inactive configurations (1)',{exact:true}).waitFor();assert.equal(await historyList.evaluate(e=>e.open),false);await historyList.getByText('Inactive configurations (1)',{exact:true}).click();await list.getByText('Configuration v1 · OFF · draft · v1 ›',{exact:true}).waitFor();assert.equal(await list.getByRole('button',{name:/Archive Publication sample/}).isDisabled(),true);
  await list.getByRole('button',{name:/Runtime Publication sample/}).click();await panel.getByText('No runtime runs recorded.',{exact:true}).waitFor();await panel.getByText('Live runtime release is OFF.',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Activate (unavailable)',exact:true}).isDisabled(),true);await panel.getByRole('button',{name:'Review readiness',exact:true}).click();await p.waitForFunction(()=>window.__calls.some(c=>c.payload.action==='reviewActivation'));assert.equal(await p.evaluate(()=>window.__calls.filter(c=>['activate','deactivate'].includes(c.payload.action)).length),0);await panel.getByRole('button',{name:'Close draft management',exact:true}).click();
  // Real editor opens a complete synthetic graph with an existing saved MP4 reference.
  // Mock callable proves review/publish transport only; backend proof is separate emulator.
  await p.evaluate(()=>{const id='30000000-0000-4000-8000-000000000002',graph={schemaVersion:1,name:'MP4 welcome sample',nodes:[
   {id:'start',type:'trigger',position:{x:0,y:0},data:{kind:'whatsapp.inbound',config:{match:'any',value:''}}},
   {id:'welcome',type:'action',position:{x:240,y:0},data:{kind:'whatsapp.interactive',config:{format:'buttons',body:'Welcome',footer:'',productId:'',header:{kind:'video',text:'',mediaId:'synthetic-video'},buttons:[{id:'how',title:'How to Use'}],listButton:'',sections:[]}}},
   {id:'end',type:'action',position:{x:480,y:0},data:{kind:'end',config:{}}}],edges:[
   {id:'e1',source:'start',sourceHandle:'next',target:'welcome',targetHandle:'in'},
   {id:'e2',source:'welcome',sourceHandle:'button:how',target:'end',targetHandle:'in'}]};window.__records[id]={id,graph,revision:1,versions:[{revision:1,graph}]};window.__videoMissing=true;});
  await launch.click();await dialog.getByLabel('Saved drafts').selectOption('30000000-0000-4000-8000-000000000002');await dialog.getByRole('button',{name:'Open',exact:true}).click();await dialog.getByText('Saved draft loaded.',{exact:true}).waitFor();
  await dialog.getByRole('button',{name:'Publish',exact:true}).click();await review.getByText('Saved MP4 is unavailable or changed. Select a valid registered video.',{exact:true}).waitFor();assert.equal(await review.getByRole('button',{name:'Publish configuration (runtime OFF)',exact:true}).count(),0);await review.getByRole('button',{name:'Close publication review',exact:true}).click();
  await p.evaluate(()=>{window.__videoMissing=false;window.__videoBadDigest=true;});await dialog.getByRole('button',{name:'Publish',exact:true}).click();await review.getByText('Configuration review unavailable. Reopen the current draft.',{exact:true}).waitFor();assert.equal(await review.getByRole('button',{name:'Publish configuration (runtime OFF)',exact:true}).count(),0);await review.getByRole('button',{name:'Close publication review',exact:true}).click();
  await p.evaluate(()=>{window.__videoBadDigest=false;window.__lostPublicationResponse=true;});await dialog.getByRole('button',{name:'Publish',exact:true}).click();await review.getByText(/Saved MP4 asset identity is bound to this review/).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='publish'&&c.payload.workflowId.endsWith('002')).length),0);
  await review.getByRole('button',{name:'Publish configuration (runtime OFF)',exact:true}).click();await review.getByText('Publication result not verified. Retry the exact request.',{exact:true}).waitFor();await review.getByRole('button',{name:'Retry exact publication',exact:true}).click();await dialog.getByText('Configuration v1 published. Runtime remains OFF; nothing sent.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>{const c=window.__calls.filter(c=>c.payload.action==='publish'&&c.payload.workflowId.endsWith('002'));return c.length===2&&c[0].payload.expectedRuntimeDigest==='b'.repeat(64)&&JSON.stringify(c[0].payload)===JSON.stringify(c[1].payload)&&window.__calls.every(c=>!['activate','deactivate'].includes(c.payload.action));}),true);
  await dialog.getByRole('button',{name:'← Back',exact:true}).click();
  const historical=list.locator('details').filter({hasText:/Inactive configurations/});if(!await historical.evaluate(e=>e.open))await historical.locator('summary').click();await list.getByRole('button',{name:/Runtime MP4 welcome sample/}).click();await panel.getByText('Live runtime release is OFF.',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'Activate (unavailable)',exact:true}).isDisabled(),true);await panel.getByRole('button',{name:'Close draft management',exact:true}).click();
  await p.close();console.log('Workflow management + MP4 publication actual browser PASS '+width);
 }
 for(const width of [390,1280]){
  const p=await open(width,true,true,true),list=p.getByRole('region',{name:'Visual workflow drafts'});
  await list.getByRole('button',{name:/Active checkout Customer checkout active/}).waitFor();assert.equal(await list.getByRole('button',{name:/New draft Draft/}).isVisible(),true);assert.equal(await list.getByRole('button',{name:/Current edited draft Configuration v1/}).isVisible(),true);
  const inactive=list.locator('details').filter({hasText:'Inactive configurations (1)'});await inactive.locator('summary').waitFor();assert.equal(await inactive.evaluate(e=>e.open),false);assert.equal(await inactive.getByRole('button',{name:/Runtime Retired CRM/}).isVisible(),false);
  const archive=list.locator('details').filter({hasText:'Archived workflows (1)'});assert.equal(await archive.evaluate(e=>e.open),false);
  await inactive.locator('summary').click();await inactive.getByRole('button',{name:/Runtime Retired CRM/}).click();await list.getByRole('region',{name:'Manage workflow draft'}).getByText('Live runtime release is OFF.',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>['save','publish','setArchived','delete','activateCustomerCheckout','stopCustomerCheckout'].includes(c.payload.action)).length),0);
  await list.getByRole('button',{name:'Close draft management'}).click();await list.getByRole('button',{name:/View canvas Active checkout/}).click();
  const activeView=p.getByRole('dialog',{name:'Visual workflow studio'});await activeView.getByText('Active v4 · Read only',{exact:true}).waitFor();assert.equal(await activeView.getByRole('button',{name:'Save draft',exact:true}).count(),0);assert.equal(await activeView.getByRole('button',{name:'Publish',exact:true}).count(),0);assert.equal(await activeView.getByRole('complementary',{name:'Workflow toolbox'}).count(),0);assert.equal(await activeView.locator('.svelte-flow__node').count(),3);
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>['save','saveFromActive','publish','setArchived'].includes(c.payload.action)).length),0);
  await activeView.getByRole('button',{name:'Edit new version',exact:true}).click();assert.equal(await activeView.getByLabel('Flow name').inputValue(),'Active checkout · next version');assert.ok(await activeView.getByRole('complementary',{name:'Workflow toolbox'}).isVisible());assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.payload.action==='saveFromActive').length),0);
  await activeView.getByRole('button',{name:'Save draft',exact:true}).click();await activeView.getByText('Next version draft saved. Active workflow unchanged.',{exact:true}).waitFor();
  const savedFork=await p.evaluate(()=>window.__calls.find(c=>c.payload.action==='saveFromActive').payload);assert.equal(savedFork.sourceWorkflowId,'active');assert.equal(savedFork.sourceVersion,4);assert.equal(savedFork.sourceEpoch,7);assert.notEqual(savedFork.workflowId,'active');assert.equal(await p.evaluate(()=>window.__records.active.activationState),'customer_checkout_active');
  await activeView.getByRole('button',{name:'← Back',exact:true}).click();await list.getByRole('button',{name:/Active checkout · next version Next version draft/}).waitFor();
  const archivedGroup=list.locator('details').filter({hasText:'Archived workflows (1)'});await archivedGroup.locator('summary').click();p.on('dialog',d=>d.accept());
  assert.equal(await list.getByRole('button',{name:/Delete Retired CRM/}).count(),0);await archivedGroup.getByRole('button',{name:/Delete Archived draft/}).click();const deletion=list.getByRole('region',{name:'Manage workflow draft'});await deletion.getByText(/draft versions and .* draft receipts verified/).waitFor();assert.equal(await p.evaluate(()=>window.__records.archived!==undefined),true);
  await deletion.getByRole('button',{name:'Delete permanently',exact:true}).click();await list.getByText('Draft permanently deleted. Active and published workflows unchanged.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__records.archived===undefined&&window.__records.active.activationState==='customer_checkout_active'),true);assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.payload.action==='deletePermanent').length),1);
  await p.close();console.log('Active view, lineage draft, collapsed history and explicit exact delete PASS '+width);
 }
 const deniedPage=await open(390,false,false);assert.equal(await deniedPage.getByRole('button',{name:'＋ New visual workflow',exact:true}).count(),0);assert.equal(await deniedPage.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts').length),0);await deniedPage.close();
}finally{await browser?.close();await vite.close();}
