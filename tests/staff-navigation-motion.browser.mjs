// Actual AppShell dynamic-loading/navigation behavior with inert fixture modules.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const moduleFixtures={
 'Dashboard.svelte':'Dashboard',
 'ReportsAnalytics.svelte':'Reports',
 'Settings.svelte':'Settings',
 'Expenses.svelte':'Expenses',
 'ExpenseMaster.svelte':'Categories',
 'PosHome.svelte':'POS',
 'WhatsAppHub.svelte':'WhatsApp',
 'WhatsAppInbox.svelte':'Inbox'
};
const data=`
const row={id:'fixture',exists:()=>true,data:()=>({role:'owner',status:'active',name:'Fixture'}),metadata:{fromCache:false,hasPendingWrites:false}};
export const doc=(_db,...p)=>p.join('/'),collection=doc,getDoc=async()=>row,getDocs=async()=>({docs:[]}),getDocFromServer=getDoc;
export const onSnapshot=(_r,optionsOrCb,maybeCb)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;queueMicrotask(()=>cb(row));return()=>{}};
export const serverTimestamp=()=>{throw Error('Unexpected write')},writeBatch=()=>{throw Error('Unexpected write')},runTransaction=()=>{throw Error('Unexpected write')};
`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5218,strictPort:true},plugins:[{name:'staff-motion-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore')return '\0motion-data';if(id==='firebase/functions')return '\0motion-functions';if(id==='firebase/auth')return '\0motion-auth';if(id==='firebase/messaging')return '\0motion-message';},load(id){
 if(id==='\0motion-data')return data;
 if(id==='\0motion-functions')return 'export const httpsCallable=()=>async()=>{throw Error("Unexpected callable")};';
 if(id==='\0motion-auth')return 'export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};';
 if(id==='\0motion-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{};';
},transform(source,id){
 if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Shell,{target:document.getElementById('app')});";
 if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
 if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false;';
 if(id.endsWith('/hr/StaffPunchReminder.svelte'))return '<script>let props=$props();</script>';
 const match=Object.keys(moduleFixtures).find(x=>id.endsWith('/'+x));
 if(match){const label=moduleFixtures[match];return `<script>import {onMount} from 'svelte';let props=$props();let draft=$state('');onMount(()=>{window.__mounts.push(${JSON.stringify(label)});return()=>window.__unmounts.push(${JSON.stringify(label)});});</script><div class="motion-fixture"><h1>Fixture ${label}</h1><label for="draft-field">Draft</label><input id="draft-field" bind:value={draft}/><button type="button" id="fixture-action">Keep working</button></div>`;}
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280])for(const reduced of [false,true]){
  const p=await browser.newPage({viewport:{width,height:844},reducedMotion:reduced?'reduce':'no-preference'});p.setDefaultTimeout(20000);
  await p.addInitScript(()=>{window.__mounts=[];window.__unmounts=[];window.__motion=[];document.addEventListener('animationstart',e=>{if(/^ww-module-enter-[ab]$/.test(e.animationName))window.__motion.push(e.animationName);});});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5218/');
  await p.getByRole('heading',{name:'Fixture Dashboard',exact:true}).waitFor();
  async function route(key,label){await p.evaluate(key=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}})),key);await p.getByRole('heading',{name:'Fixture '+label,exact:true}).waitFor();}
  const motionCount=()=>p.evaluate(()=>window.__motion.length);
  const pageContent=p.locator('.page-content');
  async function expectMotion(old){if(!reduced)await p.waitForFunction(old=>window.__motion.length>old,old);else{await p.waitForTimeout(180);assert.equal(await motionCount(),old);}const anim=await pageContent.evaluate(e=>({duration:getComputedStyle(e).animationDuration,transform:getComputedStyle(e).transform,pointer:getComputedStyle(e).pointerEvents}));assert.equal(anim.transform,'none');assert.notEqual(anim.pointer,'none');if(!reduced)assert.equal(anim.duration,'0.15s');}
  if(!reduced){await p.waitForFunction(()=>window.__motion.length===1);}else{assert.equal(await motionCount(),0);}
  let old=await motionCount();await route('reports','Reports');await expectMotion(old);
  const draft=p.getByLabel('Draft',{exact:true});await draft.fill('Keep unfinished work');await draft.focus();assert.equal(await draft.evaluate(e=>e===document.activeElement),true);
  const mountsBefore=await p.evaluate(()=>window.__mounts.length);await p.waitForTimeout(180);
  assert.equal(await draft.inputValue(),'Keep unfinished work');assert.equal(await p.evaluate(()=>window.__mounts.length),mountsBefore);
  const btn=width<=650?p.locator('.mobile-bottom-nav button').first():p.locator('.sidebar .nav-item').first();
  const motionStyle=await btn.evaluate(e=>({duration:getComputedStyle(e).transitionDuration,property:getComputedStyle(e).transitionProperty}));
  assert.equal(motionStyle.duration,reduced?'0s':'0.12s');if(!reduced)assert.equal(motionStyle.property,'transform');
  // Existing menu route semantics: the actual Expenses and Categories alias tabs.
  old=await motionCount();await route('expenses','Expenses');await expectMotion(old);
  const tabs=p.getByRole('navigation',{name:'Expenses workspace'});
  old=await motionCount();await tabs.getByRole('button',{name:'Categories',exact:true}).click();await p.getByRole('heading',{name:'Fixture Categories',exact:true}).waitFor();await expectMotion(old);
  old=await motionCount();await tabs.getByRole('button',{name:'Expenses',exact:true}).click();await p.getByRole('heading',{name:'Fixture Expenses',exact:true}).waitFor();await expectMotion(old);
  // Sensitive fullscreen billing/chat modules never receive the route effect.
  for(const [key,label] of [['pos','POS'],['whatsappInbox','Inbox'],['whatsapp','WhatsApp']]){
   old=await motionCount();await route(key,label);await p.waitForTimeout(170);assert.equal(await motionCount(),old);assert.equal(await pageContent.evaluate(e=>getComputedStyle(e).animationName),'none');assert.equal(await pageContent.evaluate(e=>getComputedStyle(e).transform),'none');
  }
  old=await motionCount();await route('settings','Settings');await expectMotion(old);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));assert.deepEqual(await p.evaluate(()=>window.__mounts),['Dashboard','Reports','Expenses','Categories','Expenses','POS','Inbox','WhatsApp','Settings']);
  console.log(width+'px '+(reduced?'reduced motion':'normal motion')+': exact route mounts, no delay/draft re-mount, 150ms opacity, nav-only press, sensitive routes excluded');await p.close();
 }
}finally{await browser.close();await vite.close();}
