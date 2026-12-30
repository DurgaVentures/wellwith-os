import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WA_ATTENDANCE_BROWSER_PORT||5206),draftId='12345678-1234-4234-8234-123456789abc';
const definition={name:'Synthetic incoming lead',trigger:{kind:'message_received',match:'',template:''},requireConsent:false,steps:[{kind:'create_crm_lead',value:'default',language:''}]};
const mock=`
const denied=()=>Object.assign(Error('Owner access required'),{code:'functions/permission-denied'});
export const onAuthStateChanged=(auth,cb)=>{const event=()=>cb(auth.currentUser);queueMicrotask(event);window.addEventListener('fixture-auth',event);return ()=>window.removeEventListener('fixture-auth',event);};
export const httpsCallable=(_f,name)=>async(payload)=>{
 const w=window;w.__calls.push({name,payload:JSON.parse(JSON.stringify(payload))});
 if(w.__denied)throw denied();
 if(name==='manageWhatsAppWorkflowDrafts'&&payload.action==='list')return {data:{drafts:[w.__draft],hasMore:false}};
 if(name==='manageWhatsAppCrmLeadWorkflow'){
  if(payload.action==='status')return {data:{...w.__runtime,canReviewIdentity:true,recent:[]}};
  if(w.__receipts[payload.requestId])return {data:{...w.__runtime,replayed:true,applied:w.__receipts[payload.requestId]}};
  if(w.__ownerStale&&payload.action==='setRoutingMode')throw Object.assign(Error('Active workflow owner needs review; disable and re-enable under an active owner.'),{code:'functions/failed-precondition'});
  if(payload.expectedVersion!==w.__runtime.version)throw Object.assign(Error('State changed'),{code:'functions/aborted'});
  const state={...w.__runtime,version:w.__runtime.version+1};
  if(payload.action==='disable'){state.enabled=false;delete state.routingMode;}
  else if(payload.action==='enable'){state.enabled=true;state.draftId=payload.draftId;state.draftRevision=payload.draftRevision;if(payload.routingMode==='present_round_robin')state.routingMode=payload.routingMode;else delete state.routingMode;}
  else if(payload.action==='setRoutingMode'){if(payload.routingMode==='present_round_robin')state.routingMode=payload.routingMode;else delete state.routingMode;}
  else throw Error('Synthetic fixture forbids other actions');
  w.__runtime=state;const applied={enabled:state.enabled,version:state.version,draftId:state.draftId,draftRevision:state.draftRevision,routingMode:state.routingMode??'legacy_default'};
  w.__receipts[payload.requestId]=applied;
  if(w.__lost){w.__lost=false;throw Error('Synthetic lost response');}
  return {data:{...state,applied}};
 }
 throw Error('Synthetic fixture forbids other actions');
};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-attendance-routing-browser-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'attendance-owner-fixture',enforce:'pre',resolveId(id){if(['firebase/functions','firebase/auth'].includes(id))return '\0routing-fixture';},load(id){if(id==='\0routing-fixture')return mock;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Workflows from './modules/whatsapp/WhatsAppWorkflows.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';import {auth} from './services/firebase/client';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><section class="page-content" id="fixture"></section></main></div>';mount(Workflows,{target:document.getElementById('fixture'),props:{legacyMode:true}});window.__switch=()=>{auth.currentUser={uid:'other-owner'};window.dispatchEvent(new Event('fixture-auth'));};`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture-owner'}},functions={},db=null,app=null;`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function open(width,denied=false){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(90000);
 await p.addInitScript(({draftId,definition,denied})=>{window.__draft={id:draftId,revision:1,status:'draft',definition,updatedAt:new Date().toISOString()};window.__runtime={enabled:true,version:4,draftId,draftRevision:1};window.__calls=[];window.__receipts={};window.__denied=denied;},{draftId,definition,denied});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded',timeout:180000});
 return p;
}
async function clickConfirm(p,name,accept){p.once('dialog',d=>accept?d.accept():d.dismiss());await p.getByRole('button',{name,exact:true}).click();}
const actions=p=>p.evaluate(()=>window.__calls.filter(x=>['enable','disable','setRoutingMode'].includes(x.payload.action)).map(x=>x.payload));
try{
 for(const width of [320,390,768,1280]){
  const p=await open(width);
  await p.getByRole('button',{name:/Synthetic incoming lead/}).click();
  const enable=p.getByRole('button',{name:'Enable present-only assignment',exact:true});
  await enable.waitFor();assert.equal(await p.getByText('Default assignment',{exact:true}).count(),1);
  await clickConfirm(p,'Enable present-only assignment',false);assert.equal((await actions(p)).length,0);
  await p.evaluate(()=>window.__lost=true);
  await clickConfirm(p,'Enable present-only assignment',true);
  await p.getByRole('button',{name:'Retry exact change',exact:true}).waitFor();
  await p.getByRole('button',{name:'Retry exact change',exact:true}).click();
  await p.getByRole('button',{name:'Return to default assignment',exact:true}).waitFor();
  const sent=await actions(p);assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(sent[0].routingMode,'present_round_robin');assert.equal(sent[0].expectedVersion,4);
  assert.equal(await p.evaluate(()=>window.__runtime.enabled),true);
  await clickConfirm(p,'Return to default assignment',true);
  await enable.waitFor();
  const after=await actions(p);assert.equal(after[2].routingMode,'legacy_default');assert.equal(after[2].expectedVersion,5);
  await clickConfirm(p,'Disable workflow',true);
  await p.getByRole('button',{name:'Enable CRM lead workflow',exact:true}).waitFor();
  const policy=p.getByLabel('Assignment policy');assert.equal(await policy.inputValue(),'legacy_default');
  await policy.selectOption('present_round_robin');
  await clickConfirm(p,'Enable CRM lead workflow',true);
  await p.getByRole('button',{name:'Return to default assignment',exact:true}).waitFor();
  const all=await actions(p);assert.equal(all[4].action,'enable');assert.equal(all[4].routingMode,'present_round_robin');assert.equal(all[4].draftId,draftId);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  assert.ok(await p.evaluate(()=>window.__calls.every(x=>['manageWhatsAppWorkflowDrafts','manageWhatsAppCrmLeadWorkflow'].includes(x.name))));
  await p.close();console.log(width+'px Owner consent cancel/enable/disable, live toggle, exact retry, default selection PASS');
 }
 const denied=await open(390,true);
 await denied.getByText('Only owners and super administrators can manage workflows.',{exact:true}).waitFor();
 assert.equal((await actions(denied)).length,0);assert.equal(await denied.getByRole('button',{name:'Enable present-only assignment',exact:true}).count(),0);await denied.close();
 console.log('Denied owner control unavailable PASS');
 const switched=await open(390);
 await switched.getByRole('button',{name:/Synthetic incoming lead/}).click();await switched.getByRole('button',{name:'Enable present-only assignment',exact:true}).waitFor();
 await switched.evaluate(()=>window.__lost=true);await clickConfirm(switched,'Enable present-only assignment',true);
 await switched.getByRole('button',{name:'Retry exact change',exact:true}).waitFor();assert.equal((await actions(switched)).length,1);
 await switched.evaluate(()=>window.__switch());await switched.getByRole('button',{name:'Return to default assignment',exact:true}).waitFor();
 assert.equal(await switched.getByRole('button',{name:'Retry exact change',exact:true}).count(),0);assert.equal((await actions(switched)).length,1);
 await switched.close();console.log('Account switch abandons stale retry and refreshes actual policy PASS');
 const stale=await open(390);
 await stale.getByRole('button',{name:/Synthetic incoming lead/}).click();await stale.getByRole('button',{name:'Enable present-only assignment',exact:true}).waitFor();
 await stale.evaluate(()=>window.__ownerStale=true);await clickConfirm(stale,'Enable present-only assignment',true);
 await stale.getByText('Active workflow owner needs review; disable and re-enable under an active owner.',{exact:true}).waitFor();
 assert.equal(await stale.evaluate(()=>window.__runtime.version),4);
 assert.equal(await stale.getByRole('button',{name:'Retry exact change',exact:true}).count(),0);
 await stale.close();console.log('Stale original enabler reports clear review message without mode change PASS');
}finally{await browser.close();await vite.close();}
