import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.ORDER_LIFECYCLE_BROWSER_PORT||5261);
const fixture=`
export const onAuthStateChanged=(auth,cb)=>{const run=()=>cb(auth.currentUser);queueMicrotask(run);window.addEventListener('fixture-auth',run);return()=>window.removeEventListener('fixture-auth',run);};
export const collection=(_db,path)=>({path});export const where=(...v)=>v;export const limit=v=>v;export const query=(...v)=>v;
export const getDocsFromServer=async()=>({size:1,docs:[{id:'synthetic-product',data:()=>({name:'Synthetic Pulp',sku:'pulp',status:'active'})}]});
export const httpsCallable=(_f,name)=>async payload=>{
 const w=window;w.__calls.push({name,payload});if(payload.action!=='list'&&payload.action!=='status'&&!(name==='manageWhatsAppPulpCampaignOffer'&&payload.action==='review')&&!(name==='manageWhatsAppOrderServiceMapping'&&['review','save'].includes(payload.action))&&!(name==='manageWhatsAppOrderServiceActivation'&&['review','enable','pause'].includes(payload.action)))throw Error('Unexpected action');
 if(name==='manageWhatsAppWorkflowDrafts')return {data:{drafts:[],hasMore:false}};
 if(name==='manageWhatsAppCrmLeadWorkflow')return {data:{enabled:false,version:0,draftId:'',draftRevision:0,canReviewIdentity:w.__owner,recent:[]}};
 if(name==='manageWhatsAppTemplates')return {data:{templates:[],catalogueHasMore:false}};
 if(name==='manageWhatsAppOrderServiceMapping'){
  if(!w.__owner)throw Object.assign(Error('Not authorized'),{code:'functions/permission-denied'});
  if(payload.action==='status')return {data:{version:w.__version,automationEnabled:w.__enabled,mappingEnabled:w.__enabled,configuredStages:w.__saved}};
  if(payload.action==='review'){
   if(w.__hold)await new Promise(r=>w.__release=r);
   if(w.__error)throw Error('Synthetic catalogue unavailable');
   return {data:{version:w.__version,reviewedAtMs:100000,reviewToken:'b'.repeat(64),rows:w.__rows,automationEnabled:false}};
  }
  if(payload.action!=='save'||payload.confirmed!==true||payload.reviewedAtMs!==100000||payload.reviewToken!=='b'.repeat(64))throw Error('Unexpected mapping save');
  w.__savePayloads.push({...payload});
  if(w.__version===payload.expectedVersion){w.__version++;w.__saved=w.__rows.filter(x=>x.state==='matched').map(x=>x.stage);}
  else if(w.__version!==payload.expectedVersion+1)throw Object.assign(Error('Stale'),{code:'functions/failed-precondition'});
  if(w.__lost){w.__lost=false;throw Error('Synthetic lost response');}
  return {data:{saved:true,version:w.__version,automationEnabled:false}};
 }
 if(name==='manageWhatsAppOrderServiceActivation'){
  if(!w.__owner)throw Object.assign(Error('Not authorized'),{code:'functions/permission-denied'});
  const state=()=>({version:w.__version,generation:w.__generation,automationEnabled:w.__enabled,configuredStages:w.__saved});
  if(payload.action==='status')return {data:state()};
  if(payload.action==='review')return {data:{...state(),reviewToken:'d'.repeat(64),reviewedAtMs:100001}};
  if(payload.action==='enable'){if(payload.expectedVersion!==w.__version||payload.confirmed!==true||payload.reviewToken!=='d'.repeat(64)||payload.reviewedAtMs!==100001)throw Error('Bad exact enable');if(!w.__enabled&&payload.expectedGeneration===w.__generation){w.__enabled=true;w.__generation++;}else if(!w.__enabled||payload.expectedGeneration!==w.__generation-1)throw Error('Bad enable generation');if(w.__lostEnable){w.__lostEnable=false;throw Error('Synthetic response lost');}return {data:state()};}
  if(payload.action==='pause'){if(payload.confirmed!==true||payload.expectedGeneration!==w.__generation)throw Error('Bad pause');w.__enabled=false;w.__generation++;return {data:state()};}
 }
 if(name==='manageWhatsAppCtwaOrdering')return {data:{enabled:false,version:0,paymentMode:'razorpay_link',adId:'',productId:'',sku:'',copy:'Welcome',prefill:'Hello',buttons:[],prepaidOnly:true}};
 if(name==='manageWhatsAppOwnerPaymentPilot')return {data:{state:'not_armed',verificationState:'not_created',automationEnabled:true,amountPaise:100,currency:'INR',notSale:true,orderCollectionEnabled:false,profileLast4:null}};
 if(name==='manageWhatsAppPaymentLinkReadiness')return {data:{state:'not_staged',version:0,collectionEnabled:false}};
 if(name==='manageWhatsAppPulpCampaignOffer')return {data:{productId:'synthetic-product',productName:'Synthetic Pulp',offerVersion:0,productRevision:'b'.repeat(64),reviewToken:'c'.repeat(64),mrpPaise:84900,discountPaise:10000,prepaidPaise:74900,floorPaise:65000,alreadyReviewed:false,collectionEnabled:false,codEnabled:false}};
 throw Error('Unknown fixture call');
};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-order-lifecycle-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'lifecycle-review-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0lifecycle-fixture';},load(id){if(id==='\0lifecycle-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture'),props:{legacyMode:true}});window.__switch=(owner,uid)=>{window.__owner=owner;auth.currentUser={uid,getIdTokenResult:async()=>({claims:{role:owner?'owner':'cashier'}})};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner',getIdTokenResult:async()=>({claims:{role:'owner'}})}},functions={},db={},app=null;`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 for(const width of [320,390,768,1280]){
  const page=await browser.newPage({viewport:{width,height:844}});page.setDefaultTimeout(30000);
  await page.addInitScript(()=>{window.__calls=[];window.__owner=true;window.__hold=false;window.__error=false;window.__version=0;window.__enabled=false;window.__generation=0;window.__lostEnable=false;window.__saved=[];window.__savePayloads=[];window.__lost=false;window.__rows=['confirmation','packing','packed','dispatched','delivered'].map((stage,i)=>({stage,label:stage,name:'synthetic_'+stage,state:i===3?'review_required':'matched',templateId:String(12345+i),language:'en',componentDigest:'a'.repeat(64)}));});
  await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await page.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});await page.getByText('Advanced settings and drafts',{exact:true}).click();
  const card=page.getByRole('region',{name:'Order update automation'}),button=card.getByRole('button',{name:'Review approved templates'});
  await card.waitFor();await card.getByText('Saved mapping not checked',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceMapping').length),0);assert.ok(await button.isDisabled());await card.getByRole('button',{name:'Check saved mapping'}).click();await card.getByText('No saved mapping',{exact:true}).waitFor();assert.equal(await card.getByText('Not checked',{exact:true}).count(),5);
  assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceMapping'&&x.payload.action==='review').length),0);
  await button.click();await card.getByText('Review required',{exact:true}).waitFor();assert.equal(await card.getByText('Template matches',{exact:true}).count(),4);assert.equal(await card.getByText('OFF',{exact:true}).count(),1);
  const bounds=await card.boundingBox();assert.ok(bounds&&bounds.x>=-1&&bounds.x+bounds.width<=width+1);
  const control=await button.boundingBox();assert.ok(control&&control.height>=44);
  if(width===390)await page.evaluate(()=>window.__lost=true);
  await card.getByRole('button',{name:'Save 4 reviewed mappings'}).click();
  if(width===390){await card.getByRole('button',{name:'Retry exact save'}).click();const saves=await page.evaluate(()=>window.__savePayloads);assert.deepEqual(saves[0],saves[1]);}
  await card.getByText('Saved mapping · 4/5 stages',{exact:true}).waitFor();assert.equal(await card.getByText('Saved · OFF',{exact:true}).count(),4);
  await page.evaluate(()=>window.__error=true);await button.click();await card.getByText('Template catalogue unavailable.',{exact:false}).waitFor();assert.equal(await card.getByText('Template matches',{exact:true}).count(),0);
  await page.evaluate(()=>{window.__error=false;window.__hold=true});await button.click();await card.getByText('Checking catalogue…',{exact:true}).waitFor();const beforeSwitch=await page.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceMapping').length);await page.evaluate(()=>window.__switch(false,'cashier-fixture'));await card.waitFor({state:'hidden'});assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceMapping').length),beforeSwitch);await page.evaluate(()=>{window.__hold=false;window.__release?.()});await page.evaluate(()=>window.__switch(true,'other-owner'));await page.getByText('Advanced settings and drafts',{exact:true}).click();await card.waitFor();await card.getByText('Saved mapping not checked',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(x=>x.name==='manageWhatsAppOrderServiceMapping').length),beforeSwitch);assert.ok(await button.isDisabled());await card.getByRole('button',{name:'Check saved mapping'}).click();await card.getByText('Saved mapping · 4/5 stages',{exact:true}).waitFor();assert.equal(await card.getByText('Template matches',{exact:true}).count(),0);assert.equal(await card.getByText('Saved · OFF',{exact:true}).count(),4);
  assert.equal(await card.getByRole('button',{name:'Check automation status'}).count(),0);
  await page.evaluate(()=>{window.__rows=window.__rows.map(x=>({...x,state:'matched'}))});await button.click();await card.getByRole('button',{name:'Save 5 reviewed mappings'}).click();
  await card.getByText('Saved mapping · 5/5 stages',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppOrderServiceActivation').length),0);
  await card.getByRole('button',{name:'Check automation status'}).click();await card.getByRole('button',{name:'Review and enable'}).click();await card.getByRole('button',{name:'Enable future verified order updates'}).waitFor();assert.equal(await page.evaluate(()=>window.__enabled),false);
  if(width===390)await page.evaluate(()=>window.__lostEnable=true);
  await card.getByRole('button',{name:'Enable future verified order updates'}).click();if(width===390){await card.getByRole('button',{name:'Retry exact enable'}).click();const payloads=await page.evaluate(()=>window.__calls.filter(c=>c.name==='manageWhatsAppOrderServiceActivation'&&c.payload.action==='enable').map(c=>c.payload));assert.deepEqual(payloads[0],payloads[1]);}
  await card.getByText('ON',{exact:true}).waitFor();assert.equal(await button.isDisabled(),true);await card.getByRole('button',{name:'Pause automatic updates'}).click();await card.getByText('OFF',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>window.__enabled),false);
  assert.ok((await page.evaluate(()=>window.__calls)).every(c=>['status','list','review'].includes(c.payload.action)||(c.name==='manageWhatsAppOrderServiceMapping'&&c.payload.action==='save')||(c.name==='manageWhatsAppOrderServiceActivation'&&['enable','pause'].includes(c.payload.action))));
  await page.close();console.log('Order lifecycle review OFF, exact template status, read-only error and UID guard PASS '+width);
 }
}finally{await browser?.close();await vite.close();}
