import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {EXHIBITION_INSTALL_TEMPLATE} from '../functions/src/whatsapp/exhibitionInstallTemplateDraft.ts';
import {REVIEWED_ORDER_TEMPLATES} from '../functions/src/whatsapp/reviewedOrderTemplates.ts';
const fixture=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});if(name!=='manageWhatsAppTemplates')throw Error('Unexpected callable');
 if(data.action==='list')return {data:{templates:w.__templates}};
 if(data.action==='create'){
   w.__templates.push({id:String(w.__templates.length+1),name:data.name,category:data.category,language:data.language,body:data.body,status:'PENDING',rejectedReason:''});
   if(w.__fail){w.__fail=false;throw Error('Synthetic unknown outcome; refresh');}
   return {data:{submitted:true}};}
 throw Error('Unexpected action');};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-reviewed-templates-vite',server:{host:'127.0.0.1',port:5177,strictPort:true},plugins:[
 {name:'reviewed-template-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import './styles/global.css';import './styles/mobile-foundation.css';mount(Hub,{target:document.getElementById('app')});`;
   if(id.endsWith('/services/firebase/client.ts'))return 'export const db=null,functions={};';
   if(id.endsWith('/WhatsAppHub.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",fixture);
   if(id.endsWith('/WhatsAppWorkflows.svelte')||id.endsWith('/WhatsAppInvoiceDeliveryConfig.svelte'))return '<script>let {call}=$props();</script>';
 }},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280]){
 const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
 await p.addInitScript(()=>{window.__calls=[];window.__templates=[];window.__fail=false;});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5177/',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:/Configuration & templates/}).click();
 await p.getByRole('button',{name:'Templates',exact:true}).click();
 await p.getByText('0 loaded · 0 approved').waitFor();
 await p.getByRole('button',{name:'＋ Create',exact:true}).click();
 const type=p.getByLabel('Template type'),submit=p.getByRole('button',{name:'Submit for Meta approval'});
 const manualName=p.getByLabel('Template name'),manualBody=p.getByLabel('Message body');
 await manualName.fill('manual_fixture');await manualBody.fill('Synthetic custom template');
 for(const spec of REVIEWED_ORDER_TEMPLATES){
   await type.selectOption(spec.name);
   assert.equal(await submit.isDisabled(),true);
   await p.getByText(spec.body,{exact:true}).waitFor();
   for(const ex of spec.examples)await p.getByText(ex,{exact:true}).waitFor();
   assert.equal(await p.locator('option[value="wellwith_order_confirmed_v1"]').count(),0);
   const checkbox=p.getByRole('checkbox',{name:/reviewed this exact template/});
   await checkbox.check();
   await p.waitForFunction(()=>!document.querySelector('button[type=submit]').disabled);
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
   if(spec===REVIEWED_ORDER_TEMPLATES[0]){
     await p.evaluate(()=>{window.__fail=true;});
     await submit.click();await p.getByText('Synthetic unknown outcome; refresh',{exact:true}).waitFor();
     await p.getByText('This template name already exists.',{exact:false}).waitFor();assert.equal(await checkbox.isChecked(),false);
   }else{
     await submit.click();await p.getByText('Template submitted to Meta for approval.',{exact:true}).waitFor();
     await p.getByRole('button',{name:'＋ Create',exact:true}).click();
   }
   await type.selectOption(spec.name);
   await p.getByText('This template name already exists.',{exact:false}).waitFor();
   assert.ok(await submit.isDisabled());
 }
 await type.selectOption('');
 assert.equal(await manualName.inputValue(),'manual_fixture');assert.equal(await manualBody.inputValue(),'Synthetic custom template');
 await submit.click();
 await p.getByText('Template submitted to Meta for approval.',{exact:true}).waitFor();
 const creates=await p.evaluate(()=>window.__calls.filter(c=>c.data.action==='create').map(c=>c.data));
 assert.equal(creates.length,6);
 assert.deepEqual(creates.slice(0,-1),REVIEWED_ORDER_TEMPLATES.map(s=>({action:'create',name:s.name,category:'UTILITY',language:'en',body:s.body,reviewedOrderTemplate:true})));
 assert.deepEqual(creates.at(-1),{action:'create',name:'manual_fixture',category:'UTILITY',language:'en',body:'Synthetic custom template'});
 await p.close();console.log(width+'px: all five exact presets, review, duplicate guard, lost response and original custom form');
}}finally{await browser.close();await vite.close();}

// Separate fixture preserves the original minimal db/functions-only client
// above. Opening the lazy Broadcast card is the only time auth is needed.
const broadcastFixture=`const httpsCallable=(_:unknown,name:string)=>async(data:any)=>{
 const w=window as any;w.__calls.push({name,data});
 if(name==='manageWhatsAppBroadcastCentre'){
  if(!['owner','super_admin'].includes(w.__role))throw Error('Permission denied');
  if(data.action==='list')return {data:{events:[{id:'fixture-event',eventName:'Fixture Jatre',startDate:'2026-12-05',endDate:'2026-12-13',revision:'a'.repeat(64),legacy:false}],campaigns:[],runtimeEnabled:false,previewEnabled:true}};
  if(data.action==='preview'){
   if(JSON.stringify(data.events)!==JSON.stringify([{id:'fixture-event',revision:'a'.repeat(64)}]))throw Error('Unexpected manifest');
   return {data:{state:'counts_only',crmExhibitionRows:2,uniqueCandidateNumbers:2,duplicateMobileRows:0,missingMobile:0,invalidMobile:0,exactAssignedCustomers:2,eventAssignmentPending:0,perEvent:[{eventId:'fixture-event',eventLabel:'Fixture Jatre',exactAssignedCustomers:2,legacy:false}],marketingEligible:0,sendEnabled:false,phonesExposed:false}};
  }
  throw Error('Unexpected Broadcast action');
 }
 if(name==='manageWhatsAppTemplates'&&data.action==='list')return {data:{templates:w.__templates}};
 throw Error('Unexpected callable');};`;
const broadcastVite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-wa-broadcast-navigation-vite',server:{host:'127.0.0.1',port:5178,strictPort:true},plugins:[
 {name:'broadcast-navigation-fixture',enforce:'pre',transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Hub from './modules/whatsapp/WhatsAppHub.svelte';import './styles/global.css';import './styles/mobile-foundation.css';mount(Hub,{target:document.getElementById('app')});`;
   if(id.endsWith('/services/firebase/client.ts'))return `export const db=null,functions={},auth={get currentUser(){return {uid:(window as any).__role+'-fixture'};}};`;
   if(id.endsWith('/WhatsAppHub.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';",broadcastFixture);
   if(id.endsWith('/WhatsAppBroadcastCentre.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",broadcastFixture).replace("import {onAuthStateChanged} from 'firebase/auth';",'const onAuthStateChanged=(auth:any,listener:any)=>{listener(auth.currentUser);return ()=>{}};');
   if(id.endsWith('/WhatsAppWorkflows.svelte')||id.endsWith('/WhatsAppInvoiceDeliveryConfig.svelte'))return '<script>let {call}=$props();</script>';
 }},svelte()]});
await broadcastVite.listen();const broadcastBrowser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{for(const width of [320,390,768,1280])for(const role of ['owner','cashier']){
 const p=await broadcastBrowser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(30000);
 const approved={id:'fixture-template',name:EXHIBITION_INSTALL_TEMPLATE.name,body:EXHIBITION_INSTALL_TEMPLATE.body,category:'MARKETING',language:'en',status:'APPROVED'};
 await p.addInitScript(({role,approved})=>{window.__calls=[];window.__role=role;window.__templates=[approved,{...approved,id:'pending',name:'pending_fixture',status:'PENDING'}];},{role,approved});
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:5178/',{waitUntil:'domcontentloaded'});
 await p.getByRole('button',{name:/Configuration & templates/}).waitFor();
 assert.deepEqual(await p.evaluate(()=>window.__calls),[],'No Broadcast or template reads before deliberate navigation');
 await p.getByRole('button',{name:/Broadcast Centre/}).click();
 const centre=p.getByRole('region',{name:'WhatsApp Broadcast Centre'});await centre.waitFor();
 const template=centre.getByLabel('Marketing template');
 if(role==='owner'){
  await template.locator('option[value="fixture-template"]').waitFor({state:'attached'});
  assert.equal(await template.locator('option[value="pending"]').count(),0);
  await template.selectOption('fixture-template');
  await centre.getByLabel('Variable 1 · source').selectOption('exhibition_name');
  await centre.getByText(EXHIBITION_INSTALL_TEMPLATE.body.replace('{{1}}','Fixture Jatre'),{exact:true}).waitFor();
  await centre.getByRole('button',{name:'Count CRM exhibition customers'}).click();
  await centre.getByText('Unique valid-format numbers',{exact:true}).waitFor();
  assert.equal(await centre.getByRole('button',{name:/Approve and queue/}).isDisabled(),true);
  assert.deepEqual(await p.evaluate(()=>window.__calls.map(c=>[c.name,c.data.action])),[['manageWhatsAppBroadcastCentre','list'],['manageWhatsAppTemplates','list'],['manageWhatsAppBroadcastCentre','preview']]);
 }else{
  await centre.getByRole('alert').filter({hasText:'authorized Owner or Super Admin'}).waitFor();
  assert.equal(await template.locator('option[value="fixture-template"]').count(),0);
  assert.equal(await centre.getByRole('button',{name:'Count CRM exhibition customers'}).isDisabled(),true);
  assert.deepEqual(await p.evaluate(()=>window.__calls.map(c=>[c.name,c.data.action])),[['manageWhatsAppBroadcastCentre','list']]);
 }
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Broadcast overflow '+width+' '+role);
 await p.getByRole('button',{name:'Back to WhatsApp Hub'}).click();
 await p.getByRole('button',{name:/Configuration & templates/}).waitFor();
 await p.close();console.log(width+'px: Broadcast lazy navigation '+role+' role, read-only counts/no send');
}}finally{await broadcastBrowser.close();await broadcastVite.close();}
