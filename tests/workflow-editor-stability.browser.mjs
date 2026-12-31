import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.WORKFLOW_STABILITY_PORT||5257);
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
 if(name==='manageAutomationWorkflowDrafts'&&payload.action==='list')return {data:{workflows:w.__legacy?[{id:w.__legacy.id,name:w.__legacy.graph.name,draftRevision:6,activationState:'off'}]:[],nextBeforeId:null}};
 if(name==='manageAutomationWorkflowDrafts'&&payload.action==='get'&&payload.workflowId===w.__legacy?.id)return {data:w.__legacy};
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
 for(const width of [320,390,768,1280,1363,1366]){
  const p=await browser.newPage({viewport:{width,height:width===1366?680:width===1363?936:1000}});p.setDefaultTimeout(18000);
  await p.addInitScript(()=>{window.__calls=[];window.__owner=true;});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.clock.install();await p.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
  const launch=p.getByRole('button',{name:'＋ New visual workflow',exact:true});await launch.click();
  const d=p.getByRole('dialog',{name:'Visual workflow studio'});await d.waitFor();await d.getByRole('button',{name:'Save draft',exact:true}).waitFor();
  const name=d.getByLabel('Flow name');await name.fill('Unsaved '+width);
  const tools=d.getByRole('complementary',{name:'Workflow toolbox'});const firstCanvas=d.getByRole('region',{name:'Pan and zoom workflow canvas'});const firstViewport=firstCanvas.locator('.svelte-flow__viewport'),firstTransform=await firstViewport.evaluate(e=>getComputedStyle(e).transform);if(width===1363){await tools.getByRole('button',{name:/Incoming WhatsApp/}).dragTo(firstCanvas,{targetPosition:{x:110,y:90}});}else await tools.getByRole('button',{name:/Incoming WhatsApp/}).click();await p.clock.fastForward(100);assert.equal(await firstViewport.evaluate(e=>getComputedStyle(e).transform),firstTransform,'First add preserves viewport');
  await d.getByRole('button',{name:'Close node inspector'}).click();
  if(width===1363){await tools.getByRole('button',{name:'＋ Interactive WhatsApp message',exact:true}).click();const editor=d.getByRole('region',{name:'Interactive WhatsApp message editor'});await editor.waitFor();await p.clock.fastForward(100);const card=firstCanvas.locator('.svelte-flow__node').last(),cb=await card.boundingBox(),bounds=await firstCanvas.boundingBox();assert.ok(cb&&bounds&&cb.x>=bounds.x-2&&cb.x+cb.width<=bounds.x+bounds.width+2,'Click-added interactive fully visible even with inspector');await editor.getByLabel('Header',{exact:true}).selectOption('video');await editor.getByLabel(/Message body/).fill('Synthetic owner body');await editor.getByLabel(/Button 1/).fill('Order now');await editor.getByRole('button',{name:'＋ Add button'}).click();await editor.getByLabel(/Button 2/).fill('How to Use');await p.evaluate(()=>{window.__holdRuntime=true;window.dispatchEvent(new Event('online'));});await p.waitForFunction(()=>typeof window.__releaseRuntime==='function');assert.equal(await editor.getByRole('button',{name:'Choose saved media'}).isDisabled(),true);assert.equal(await editor.getByLabel(/Message body/).inputValue(),'Synthetic owner body');await p.evaluate(()=>{window.__releaseRuntime();delete window.__releaseRuntime;});await p.waitForFunction(()=>!document.querySelector('.automation-fullscreen .primary').disabled);await editor.getByRole('button',{name:'Choose saved media'}).click();await editor.getByLabel('Saved file').waitFor();assert.equal(await editor.getByLabel(/Button 2/).inputValue(),'How to Use');await d.getByRole('button',{name:'Close node inspector'}).click();}else{await tools.getByRole('button',{name:'＋ End',exact:true}).click();await d.getByRole('button',{name:'Close node inspector'}).click();}
  const canvas=d.getByRole('region',{name:'Pan and zoom workflow canvas'}),nodes=canvas.locator('.svelte-flow__node');
  assert.equal(await nodes.count(),2);
  await d.getByRole('button',{name:'Arrange',exact:true}).click();
  await p.clock.fastForward(500);
  // Real DOM pointer drag of a node before background verification.
  await canvas.scrollIntoViewIfNeeded();const node=nodes.first();const before=await node.getAttribute('style');
  const body=node.locator('.flow-node strong');await body.scrollIntoViewIfNeeded();const box=await body.boundingBox();assert.ok(box);
  await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();await p.mouse.move(box.x+box.width/2+16,box.y+box.height/2+16,{steps:5});await p.mouse.up();await p.clock.fastForward(100);
  assert.notEqual(await node.getAttribute('style'),before,'Actual node position changes');
  // Real pointer connection, then verify it survives the timer, online and visibility refreshes.
  const src=nodes.first().locator('.svelte-flow__handle.source'),dst=nodes.last().locator('.svelte-flow__handle.target');assert.equal(await src.count(),1);assert.equal(await dst.count(),1);
  await canvas.scrollIntoViewIfNeeded();const sb=await src.boundingBox(),tb=await dst.boundingBox();assert.ok(sb&&tb,'Handle geometries');
  await p.mouse.move(sb.x+sb.width/2,sb.y+sb.height/2);await p.mouse.down();await p.mouse.move(tb.x+tb.width/2,tb.y+tb.height/2,{steps:12});await p.mouse.up();await p.clock.fastForward(150);
  assert.equal(await canvas.locator('.svelte-flow__edge').count(),1,'Actual drag connects both handles exactly once');
  const dragAgain=async()=>{const a=await src.boundingBox(),b=await dst.boundingBox();await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();await p.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:8});await p.mouse.up();await p.clock.fastForward(100);};await dragAgain();assert.equal(await canvas.locator('.svelte-flow__edge').count(),1,'Duplicate pointer connection rejected');
  let expectedEdges=1,expectedNodes=2;if(width===1363){await tools.getByRole('button',{name:'＋ End',exact:true}).click();await d.getByRole('button',{name:'Close node inspector'}).click();await d.getByRole('button',{name:'Arrange',exact:true}).click();await p.clock.fastForward(200);const branches=nodes.nth(1).locator('.svelte-flow__handle.source'),end=nodes.last().locator('.svelte-flow__handle.target');assert.equal(await branches.count(),2);for(let x=0;x<2;x++){const a=await branches.nth(x).boundingBox(),b=await end.boundingBox();assert.ok(a&&b);await p.mouse.move(a.x+a.width/2,a.y+a.height/2);await p.mouse.down();await p.mouse.move(b.x+b.width/2,b.y+b.height/2,{steps:10});await p.mouse.up();await p.clock.fastForward(100);}expectedEdges=3;expectedNodes=3;assert.equal(await canvas.locator('.svelte-flow__edge').count(),expectedEdges,'Two distinct named button branch connections');}
  const viewport=canvas.locator('.svelte-flow__viewport'),beforeTest=await viewport.evaluate(e=>getComputedStyle(e).transform),rectBefore=await canvas.boundingBox();await d.getByRole('button',{name:'Test Run',exact:true}).click();await d.getByRole('region',{name:'Sample path test'}).waitFor();assert.equal(await viewport.evaluate(e=>getComputedStyle(e).transform),beforeTest,'Test run preserves viewport');const rectAfter=await canvas.boundingBox();assert.deepEqual(rectAfter,rectBefore,'Test run does not resize or shift canvas');const sample=await d.getByRole('region',{name:'Sample path test'}).boundingBox();assert.ok(sample&&sample.y>=0&&sample.y+sample.height<=(width===1366?680:width===1363?936:1000)+1,'Test Run panel visible');await d.getByRole('button',{name:'Close sample test'}).click();
  await p.evaluate(()=>{delete window.__releaseRuntime;window.__holdRuntime=true;});
  await p.clock.fastForward(61000);await p.waitForFunction(()=>typeof window.__releaseRuntime==='function');
  assert.equal(await d.isVisible(),true,'Dialog mounted during periodic verification');assert.equal(await name.inputValue(),'Unsaved '+width);assert.equal(await nodes.count(),expectedNodes);assert.equal(await canvas.locator('.svelte-flow__edge').count(),expectedEdges);
  assert.equal(await d.getByRole('button',{name:'Save draft',exact:true}).isDisabled(),true);
  await p.evaluate(()=>window.__releaseRuntime());await d.getByRole('button',{name:'Save draft',exact:true}).waitFor();await p.waitForFunction(()=>!document.querySelector('.automation-fullscreen .primary').disabled);
  await p.evaluate(()=>{window.__runtimeFailure='transient';window.dispatchEvent(new Event('online'));});
  await d.getByText('Access check interrupted. Your draft is still here; saving is paused.',{exact:false}).waitFor();assert.equal(await name.inputValue(),'Unsaved '+width);assert.equal(await canvas.locator('.svelte-flow__edge').count(),expectedEdges);
  await name.fill('Still editing '+width);assert.equal(await d.getByRole('button',{name:'Save draft',exact:true}).isDisabled(),true);
  await p.evaluate(()=>{window.__runtimeFailure=null;document.dispatchEvent(new Event('visibilitychange'));});await p.waitForFunction(()=>!document.querySelector('.automation-fullscreen .primary').disabled);
  assert.equal(await name.inputValue(),'Still editing '+width);assert.equal(await canvas.locator('.svelte-flow__edge').count(),expectedEdges);
  await p.keyboard.press('Escape');assert.equal(await d.isVisible(),true,'Escape cannot dismiss unsaved board');
  assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts'&&!['list','get'].includes(c.payload.action)).length),0);
  await p.evaluate(()=>{window.__runtimeFailure='deny';window.dispatchEvent(new Event('online'));});await d.waitFor({state:'detached'});assert.equal(await launch.count(),0,'Explicit permission loss hides studio');
  await p.evaluate(()=>{window.__runtimeFailure=null;window.__switch(true,'second-owner');});await launch.click();await d.waitFor();assert.equal(await name.inputValue(),'','New actor never receives prior actor draft');
  if(width===1366){await p.evaluate(()=>{window.__legacy={id:'11111111-1111-4111-8111-111111111111',draftRevision:6,graph:{schemaVersion:1,name:'Legacy synthetic',nodes:[{id:'trigger',type:'trigger',position:{x:16,y:32},data:{kind:'whatsapp.inbound',config:{match:'any',value:''}}},{id:'assign',type:'action',position:{x:256,y:32},data:{kind:'crm.assign',config:{policy:'existing_round_robin',staffUid:''}}}],edges:[{id:'canonical',source:'trigger',sourceHandle:'next',target:'assign',targetHandle:'in'},{id:'xy-edge__triggernext-assignin',source:'trigger',sourceHandle:'next',target:'assign',targetHandle:'in'}]}};});await d.getByRole('button',{name:'Refresh status'}).click();await d.getByLabel('Saved drafts').selectOption('11111111-1111-4111-8111-111111111111');await d.getByRole('button',{name:'Open',exact:true}).click();await d.getByText('Recovered 1 duplicate visual connection.',{exact:false}).waitFor();await canvas.locator('.svelte-flow__edge').first().waitFor({state:'attached'});assert.equal(await canvas.locator('.svelte-flow__edge').count(),1);assert.equal(await d.getByLabel('Autosave after first save').isChecked(),false);await d.getByRole('button',{name:'Validate',exact:true}).click();await d.getByText('Connect Assign lead · next step',{exact:true}).waitFor();assert.equal(await d.getByText('Invalid or duplicate connection',{exact:false}).count(),0);assert.equal(await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageAutomationWorkflowDrafts'&&!['list','get'].includes(c.payload.action)).length),0);}
  await p.evaluate(()=>window.__switch(false,null));await d.waitFor({state:'detached'});assert.equal(await launch.count(),0,'Sign-out hides studio');
  await p.close();console.log('Workflow stability PASS '+width+'px: real drag/connect, >60s, transient recovery, visibility/online, Escape, deny/switch/sign-out, zero writes');
 }
}finally{await browser?.close();await vite.close();}
