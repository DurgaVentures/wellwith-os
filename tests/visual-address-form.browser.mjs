import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.VISUAL_ADDRESS_FORM_PORT||5269);
const fixture=`
export const onAuthStateChanged=(auth,cb)=>{let run=()=>cb(auth.currentUser);queueMicrotask(run);window.addEventListener('fixture-auth',run);return()=>window.removeEventListener('fixture-auth',run);};
export const collection=(...a)=>a;export const where=(...a)=>a;export const limit=x=>x;export const query=(...a)=>a;export const getDocsFromServer=async()=>({docs:[],size:0});
export const httpsCallable=(_f,name)=>async payload=>{
 const w=window;w.__calls.push({name,payload:JSON.parse(JSON.stringify(payload))});
 if(name==='manageWhatsAppCrmLeadWorkflow'&&payload.action==='status')return {data:{enabled:false,version:2,draftId:'synthetic-only',draftRevision:1,canReviewIdentity:w.__owner,recent:[]}};
 if(name==='manageAutomationWorkflowDrafts'){if(!w.__owner)throw Object.assign(Error('Denied'),{code:'functions/permission-denied'});if(payload.action==='list')return {data:{workflows:w.__draft?[{id:w.__draft.workflowId,name:w.__draft.graph.name,draftRevision:w.__draft.expectedRevision+1,activationState:'off'}]:[],nextBeforeId:null}};if(payload.action==='save'){w.__draft=payload;return {data:{id:payload.workflowId,draftRevision:payload.expectedRevision+1,executionEnabled:false}};}if(payload.action==='get')return {data:{id:w.__draft.workflowId,draftRevision:w.__draft.expectedRevision+1,graph:w.__draft.graph,executionEnabled:false}};if(['reviewNativeAddressForm','createNativeAddressForm','publishNativeAddressForm'].includes(payload.action)){if(payload.workflowId!==w.__draft.workflowId||payload.expectedRevision!==w.__draft.expectedRevision+1||!w.__draft.graph.nodes.some(n=>n.id===payload.nodeId&&n.data.kind==='whatsapp.address_form'))throw Error('Wrong saved version');if(payload.action==='createNativeAddressForm'){if(payload.confirmed!==true||w.__providerState)throw Error('Wrong create');w.__providerState='draft_ready';}if(payload.action==='publishNativeAddressForm'){if(payload.confirmed!==true||w.__providerState!=='draft_ready')throw Error('Wrong publish');w.__providerState='published';}return {data:{state:w.__providerState??'not_created',providerId:w.__providerState?'123456789':null,schemaDigest:'c'.repeat(64),executionEnabled:false}};}if(payload.action==='reviewPublication')return {data:{id:payload.workflowId,draftRevision:1,digest:'a'.repeat(64),publicationVersion:0,capability:'visual_text_buttons_v1',issues:['address: action is authoring-only: whatsapp.address_form'],executionEnabled:false}};}
 throw Error('Unexpected call '+name+':'+payload.action);
};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-workflow-stability-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'stability-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth','firebase/firestore'].includes(id))return '\0stability-fixture';},load(id){if(id==='\0stability-fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame whatsapp-focus"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture')});window.__switch=(owner,uid)=>{window.__owner=owner;auth.currentUser=uid?{uid}:null;window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner'}},db={},app=null,functions={};`;
}},svelte()]});await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:800}});p.setDefaultTimeout(18000);
  await p.addInitScript(()=>{window.__calls=[];window.__owner=true;});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('button',{name:'＋ New visual workflow',exact:true}).click();
  await p.getByRole('textbox',{name:'Flow name'}).fill('Synthetic reusable address');
  const tools=p.getByRole('complementary',{name:'Workflow toolbox'});await tools.getByRole('button',{name:/Incoming WhatsApp/}).click();
  await tools.getByRole('button',{name:/Delivery address form/}).click();
  const ed=p.getByRole('region',{name:'Delivery address form editor'});await ed.waitFor();
  assert.ok(await ed.getByText('Draft preview only.',{exact:false}).count());
  await ed.getByLabel('Form title',{exact:true}).fill('Address / ವಿಳಾಸ');
  await ed.getByText('Field labels & quantity',{exact:true}).click();
  await ed.getByLabel('Maximum product quantity').fill('3');await ed.getByLabel('Maximum product quantity').press('Tab');
  const preview=ed.getByRole('region',{name:'Synthetic native form preview'});await preview.getByText('Address / ವಿಳಾಸ',{exact:true}).waitFor();await preview.getByText('(sample · locked)',{exact:true}).waitFor();assert.ok(await preview.getByText('Quantity / ಪ್ರಮಾಣ · 1–3',{exact:true}).count());
  await p.getByRole('button',{name:'Close node inspector'}).click();
  assert.ok(await p.getByText('submitted',{exact:true}).count());
  await p.getByRole('button',{name:'Save draft',exact:true}).click();
  await p.getByText('Draft saved. No activation or publication.',{exact:true}).waitFor();
  const saved=await p.evaluate(()=>window.__draft.graph.nodes.find(n=>n.data.kind==='whatsapp.address_form'));assert.equal(saved.data.config.title,'Address / ವಿಳಾಸ');assert.equal(saved.data.config.maxQuantity,3);assert.ok(!('mobile' in saved.data.config));
  const calls=await p.evaluate(()=>window.__calls.map(x=>[x.name,x.payload.action]));assert.ok(calls.every(([name,action])=>name==='manageWhatsAppCrmLeadWorkflow'&&action==='status'||name==='manageAutomationWorkflowDrafts'&&['list','save','get'].includes(action)));
  const addressNode=p.locator('.svelte-flow__node').filter({hasText:'Delivery address form'});await addressNode.click();const providerEditor=p.getByRole('region',{name:'Delivery address form editor'});await providerEditor.getByText('Native WhatsApp form',{exact:true}).click();await providerEditor.getByRole('button',{name:'Check native form status'}).click();await providerEditor.getByRole('button',{name:'Create native form draft'}).click();await providerEditor.getByText('Native draft verified · ready to publish',{exact:true}).waitFor();const publish=providerEditor.getByRole('button',{name:'Publish native form',exact:true});assert.equal(await publish.isDisabled(),true);await providerEditor.getByRole('checkbox',{name:/I confirm publishing/}).check();await publish.click();await providerEditor.getByRole('button',{name:'Use this published form'}).click();assert.equal(await providerEditor.getByLabel('Connected form').inputValue(),'123456789');assert.equal(await p.evaluate(()=>window.__providerState),'published');const ops=await p.evaluate(()=>window.__calls.filter(x=>['reviewNativeAddressForm','createNativeAddressForm','publishNativeAddressForm'].includes(x.payload.action)).map(x=>x.payload));assert.deepEqual(ops.map(x=>x.action),['reviewNativeAddressForm','createNativeAddressForm','publishNativeAddressForm']);assert.ok(ops.every(x=>x.expectedRevision===1&&!('providerFlowId' in x)&&!('config' in x)));assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),false);
  console.log('Address form actual canvas authoring passed at',width);await p.close();
 }
}finally{await browser?.close();await vite.close()}
