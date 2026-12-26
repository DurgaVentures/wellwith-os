import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5187,strictPort:true},plugins:[{name:'notification-invite-fixture',enforce:'pre',transform(_,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Invite from './modules/customerStore/CustomerPushInvite.svelte';import {auth} from './services/firebase/client';mount(Invite,{target:document.getElementById('app'),props:{uid:auth.currentUser.uid,openProfile:()=>window.__profile=true}});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:new URLSearchParams(location.search).get('uid')||'fixture-one'}};`;
 if(id.endsWith('/modules/customerStore/customerPush.ts'))return `export async function storePushSupported(){return !window.__unsupported}export async function readStorePush(){window.__reads++;return {enabled:!!window.__enabled,marketing:false,bindingId:''}}export async function enableStorePush(marketing){window.__enableCalls.push(marketing);return {enabled:true,marketing,bindingId:'synthetic'}};`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try {
 for(const width of [320,390,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);
  await p.addInitScript(()=>{window.__enableCalls=[];window.__reads=0;window.__unsupported=new URLSearchParams(location.search).has('unsupported');window.__enabled=new URLSearchParams(location.search).has('enabled');});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5187/?uid=fixture-one');
  const invite=p.getByRole('dialog',{name:'Stay updated on your orders'});await invite.waitFor();
  assert.ok(await p.locator('dialog:modal').isVisible());
  assert.equal(await p.getByRole('checkbox').isChecked(),false);
  assert.deepEqual(await p.evaluate(()=>window.__enableCalls),[]);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  await p.getByRole('button',{name:'No thanks'}).click();await invite.waitFor({state:'detached'});
  await p.reload();await p.waitForTimeout(300);assert.equal(await invite.count(),0);
  await p.goto('http://127.0.0.1:5187/?uid=fixture-two');await invite.waitFor();
  await p.getByRole('button',{name:'Enable notifications'}).click();await invite.waitFor({state:'detached'});
  assert.deepEqual(await p.evaluate(()=>window.__enableCalls),[false]);
  await p.goto('http://127.0.0.1:5187/?uid=fixture-three');await invite.waitFor();
  await p.getByRole('checkbox').check();await p.getByRole('button',{name:'Enable notifications'}).click();await invite.waitFor({state:'detached'});
  assert.deepEqual(await p.evaluate(()=>window.__enableCalls),[true]);
  await p.goto('http://127.0.0.1:5187/?uid=fixture-four&enabled=1');await p.waitForTimeout(500);assert.equal(await invite.count(),0);assert.deepEqual(await p.evaluate(()=>window.__enableCalls),[]);
  await p.goto('http://127.0.0.1:5187/?uid=fixture-five&unsupported=1');await invite.waitFor();
  assert.equal(await p.getByRole('button',{name:'Enable notifications'}).count(),0);await p.getByRole('button',{name:'Notification settings'}).click();assert.equal(await p.evaluate(()=>window.__profile),true);
  await p.goto('http://127.0.0.1:5187/?uid=fixture-six');await invite.waitFor();await p.keyboard.press('Escape');await invite.waitFor({state:'detached'});assert.deepEqual(await p.evaluate(()=>window.__enableCalls),[]);
  console.log(width+'px: explicit tap only, optional offers, per-account dismissal, registered and unsupported paths passed');await p.close();
 }
}finally{await browser.close();await vite.close();}
