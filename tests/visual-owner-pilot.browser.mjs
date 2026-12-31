import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WORKFLOW_OWNER_PILOT_PORT||5262);
const fixture=`
export const onAuthStateChanged=(auth,cb)=>{let run=()=>cb(auth.currentUser);queueMicrotask(run);window.addEventListener('fixture-auth',run);return()=>window.removeEventListener('fixture-auth',run);};
export const collection=(...a)=>a;export const where=(...a)=>a;export const limit=x=>x;export const query=(...a)=>a;export const getDocsFromServer=async()=>({docs:[],size:0});
export const httpsCallable=(_f,name)=>async payload=>{
 const w=window;w.__calls.push({name,payload:JSON.parse(JSON.stringify(payload))});
 if(name==='manageWhatsAppCrmLeadWorkflow'&&payload.action==='status'){
  if(w.__holdRuntime){await new Promise(r=>w.__releaseRuntime=r);w.__holdRuntime=false;}
  if(w.__runtimeFailure==='transient')throw Object.assign(Error('Transient'),{code:'functions/unavailable'});
  if(w.__runtimeFailure==='deny')throw Object.assign(Error('Denied'),{code:'functions/permission-denied'});
  return {data:{enabled:false,version:2,draftId:'synthetic-only',draftRevision:1,canReviewIdentity:w.__owner,recent:[]}};
 }
 if(name==='manageAutomationWorkflowDrafts'&&payload.action==='list')return {data:{workflows:[{id:w.__crm.id,name:w.__crm.graph.name,draftRevision:1,activationState:w.__active?'owner_test':'off',publicationVersion:w.__published?1:0,publishedDraftRevision:w.__published?1:null}],nextBeforeId:null}};
 if(name==='manageAutomationWorkflowDrafts'&&payload.workflowId===w.__crm?.id){
  if(payload.action==='get')return {data:{...w.__crm,draftRevision:1,publicationVersion:w.__published?1:0,publishedDraftRevision:w.__published?1:null}};
  if(payload.action==='reviewPublication')return {data:{id:w.__crm.id,draftRevision:1,digest:'a'.repeat(64),publicationVersion:0,capability:'visual_crm_assign_followup_v1',issues:[],executionEnabled:false}};
  if(payload.action==='publish'){if(payload.expectedCapability!=='visual_crm_assign_followup_v1'||payload.expectedDigest!=='a'.repeat(64)||payload.confirmed!==true)throw Error('Invalid publish');w.__published=true;return {data:{id:w.__crm.id,draftRevision:1,publicationVersion:1,executionEnabled:false}};}
  if(payload.action==='runtimeStatus'||payload.action==='reviewActivation')return {data:{workflowId:w.__crm.id,publicationVersion:1,publishedDraftRevision:1,publishedDigest:'a'.repeat(64),publishedRuntimeDigest:'b'.repeat(64),lineEpoch:w.__epoch,storedState:w.__active?'configured_active':'off',runtimeEnabled:false,activationAvailable:false,deactivationAvailable:false,ownerTestAvailable:w.__super&&!w.__active,ownerTestStopAvailable:w.__super&&w.__active,ownerTestState:w.__active?(w.__held?'held':'armed'):'off',ownerTestExpiresAtMs:w.__active?Date.now()+900000:null,reasons:['Own-number test only. No customer-wide sends.']}};
  if(payload.action==='runLogs')return {data:{workflowId:w.__crm.id,rows:[],nextBeforeId:null,runtimeEnabled:false}};
  if(['issueOwnerTest','startOwnerTest','stopOwnerTest'].includes(payload.action)){if(!w.__super||payload.expectedDigest!=='a'.repeat(64)||payload.expectedRuntimeDigest!=='b'.repeat(64)||payload.expectedEpoch!==w.__epoch||payload.expectedVersion!==1)throw Error('Wrong exact action');if(payload.action==='issueOwnerTest')return {data:{workflowId:w.__crm.id,challengeId:'c'.repeat(64),challengeText:'WW OWNER VERIFY '+'d'.repeat(32),ownerPhoneLast4:'0001',expiresAtMs:Date.now()+300000,runtimeEnabled:false}};if(payload.confirmed!==true||payload.action==='startOwnerTest'&&payload.challengeId!=='c'.repeat(64))throw Error('Wrong exact proof');w.__active=payload.action==='startOwnerTest';w.__epoch++;return {data:{workflowId:w.__crm.id,epoch:w.__epoch,ownerTestState:w.__active?'armed':'off',runtimeEnabled:false}};}
 }
 if(name==='manageWhatsAppMedia'&&payload.action==='list')return {data:{media:[]}};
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
  const p=await browser.newPage({viewport:{width,height:900}});p.setDefaultTimeout(18000);
  await p.addInitScript(()=>{window.__calls=[];window.__owner=true;window.__super=innerWidth!==320;window.__published=true;window.__active=false;window.__epoch=0;window.__crm={id:'11111111-1111-4111-8111-111111111111',graph:{name:'Synthetic MP4 workflow'}};});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  await p.getByRole('button',{name:/Runtime Synthetic MP4 workflow/}).click();
  const panel=p.getByRole('region',{name:'Manage workflow draft'});await panel.getByText('Own-number test only. No customer-wide sends.').waitFor();
  if(width===320){assert.equal(await panel.getByRole('button',{name:'Activate (unavailable)'}).isDisabled(),true);assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.payload.action==='issueOwnerTest').length),0);}else{
   await panel.getByRole('button',{name:'Prepare own-number test',exact:true}).click();
   await panel.getByLabel('Owner verification code').waitFor();assert.equal(await panel.getByLabel('Owner verification code').inputValue(),'WW OWNER VERIFY '+'d'.repeat(32));assert.equal(await p.evaluate(()=>window.__active),false);
   await panel.getByRole('button',{name:'Start own-number test',exact:true}).click();await panel.getByRole('button',{name:'Stop own-number test'}).waitFor();assert.equal(await p.evaluate(()=>window.__active),true);
   assert.equal(await p.getByRole('button',{name:/Synthetic MP4 workflow.*Own-number test configured/}).isDisabled(),true);
   await p.evaluate(()=>window.__held=true);await panel.getByRole('button',{name:'Review readiness'}).click();await panel.getByText('The test is held. Stop it and review before testing again.').waitFor();assert.equal(await panel.getByRole('button',{name:'Stop own-number test'}).isEnabled(),true);
   await panel.getByRole('button',{name:'Stop own-number test',exact:true}).click();await panel.getByRole('button',{name:'Prepare own-number test',exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__active),false);
   const ops=await p.evaluate(()=>window.__calls.filter(x=>['issueOwnerTest','startOwnerTest','stopOwnerTest'].includes(x.payload.action)).map(x=>x.payload));assert.deepEqual(ops.map(x=>x.action),['issueOwnerTest','startOwnerTest','stopOwnerTest']);assert.equal(ops[1].expectedEpoch,0);assert.equal(ops[2].expectedEpoch,1);assert.ok(ops.every(x=>x.expectedRuntimeDigest==='b'.repeat(64)&&!('recipient' in x)));
  }
  console.log('Own-number visual pilot controls passed at',width);await p.close();
 }
}finally{await browser?.close();await vite.close()}
