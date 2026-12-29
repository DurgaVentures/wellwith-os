import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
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
