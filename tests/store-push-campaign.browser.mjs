import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const mock=`export const httpsCallable=(_,name)=>async data=>{window.__calls.push(data);const preview={id:'fixture',title:'Fixture offer',body:'Fixture message',state:'preview',customers:2,devices:3,accepted:0,failed:0,skipped:0,uncertain:0};if(data.action==='preview')return {data:preview};if(data.action==='send'){if(data.confirm!==true)throw Error('confirmation missing');if(window.__failSend)throw Error('connection lost');return {data:{...preview,state:'completed',accepted:2,skipped:1}};}if(data.action==='status')return {data:{...preview,state:'completed',accepted:2,skipped:1}};return {data:{campaigns:[{...preview,state:'completed',accepted:2,skipped:1}]}};};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5193,strictPort:true},plugins:[{name:'fixture',enforce:'pre',transform(source,id){if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Panel from './modules/marketing/StorePushCampaigns.svelte';mount(Panel,{target:document.getElementById('app')});";if(id.endsWith('/services/firebase/client.ts'))return 'export const functions={};';if(id.endsWith('/StorePushCampaigns.svelte'))return source.replace("import {httpsCallable} from 'firebase/functions';",mock.replace('export const','const'));}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});await p.addInitScript(()=>{window.__calls=[];window.__failSend=false;});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:5193/');
  const panel=p.getByRole('region',{name:'Customer push notifications'});await panel.waitFor();
  await panel.getByLabel('Title',{exact:true}).fill('Fixture offer');await panel.getByLabel('Message',{exact:true}).fill('Fixture message');
  const preview=panel.getByRole('button',{name:'Preview eligible audience'});await preview.click();await panel.getByText('2 opted-in customers · 3 devices').waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.action==='send').length),0);
  await panel.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.action==='send').length),0);
  await preview.click();await panel.getByText('2 opted-in customers · 3 devices').waitFor();if(width===390)await p.evaluate(()=>window.__failSend=true);
  await panel.getByRole('button',{name:'Confirm and send to 3 devices'}).click();
  if(width===390){await panel.getByText(/Send result not confirmed/).waitFor();await panel.getByRole('button',{name:'Check status'}).click();}
  await panel.getByText('Campaign: completed').waitFor();assert.equal(await p.evaluate(()=>window.__calls.filter(x=>x.action==='send'&&x.confirm===true).length),1);
  await panel.getByRole('button',{name:'View send history'}).click();await panel.getByText('completed · 2 accepted · 3 targeted').waitFor();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.close();
  console.log(width+'px: preview, cancel, explicit confirm, status and history verified');
 }
}finally{await browser.close();await vite.close();}
