// Actual AppShell + Dashboard, isolated synthetic staff identities and inert module destinations.
// No production Firebase, calls or write operations. The existing module-specific suites cover child behavior.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const shell=readFileSync('src/app/AppShell.svelte','utf8');
const paths=new Map([...shell.matchAll(/^    (\w+): \(\) => import\('\.\.\/(.*?)'\),?$/gm)].map(([,key,path])=>[path,key]));
const data=`
const role=new URLSearchParams(location.search).get('role');
const row={id:'fixture',exists:()=>true,data:()=>({role,status:'active',name:'Fixture'}),metadata:{fromCache:false,hasPendingWrites:false}};
export const doc=(_db,...p)=>p.join('/'),collection=doc,getDoc=async()=>row,getDocs=async()=>({docs:[],size:0}),getDocFromServer=getDoc;
export const onSnapshot=(_r,optionsOrCb,maybeCb)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;queueMicrotask(()=>cb(row));return()=>{}};
export const query=(...x)=>x,where=query,limit=query,orderBy=query;
export const serverTimestamp=()=>{throw Error('Unexpected write')},writeBatch=serverTimestamp,runTransaction=serverTimestamp;
`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5229,strictPort:true},plugins:[{
 name:'workspace-navigation-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/firestore')return '\0nav-data';if(id==='firebase/functions')return '\0nav-functions';if(id==='firebase/auth')return '\0nav-auth';if(id==='firebase/messaging')return '\0nav-message';},
 load(id){
 if(id==='\0nav-data')return data;
 if(id==='\0nav-functions')return 'export const httpsCallable=()=>async()=>{throw Error("Unexpected callable")};';
 if(id==='\0nav-auth')return 'export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};';
 if(id==='\0nav-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{};';
 },
 transform(source,id){
 if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import {workspaceGroupsFor,dailyActionsFor,mobileActionsFor,customerTabsFor} from './app/workspaceNavigation';import {getAllowedModules} from './permissions/rbac';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';const role=new URLSearchParams(location.search).get('role');window.__policy={groups:workspaceGroupsFor(role),daily:dailyActionsFor(role),mobile:mobileActionsFor(role),tabs:customerTabsFor(role),allowed:getAllowedModules(role)};mount(Shell,{target:document.getElementById('app')});";
 if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
 if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false;';
 if(['/hr/StaffPunchReminder.svelte','/hr/CounterHandoverExceptions.svelte','/pos/CashierShiftPanel.svelte'].some(x=>id.endsWith(x)))return '<script>let props=$props();</script>';
 const relative=id.split('/src/')[1]?.split('?')[0];if(relative&&paths.has(relative)&&!relative.endsWith('/Dashboard.svelte'))return `<script>let props=$props();</script><h1 data-testid="fixture-module">{props.initialModule||${JSON.stringify(paths.get(relative))}}</h1>`;
 }} ,svelte()]});
await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
 for(const width of [320,390,768,1280])for(const role of roles){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5229/?role='+role);
  const quick=p.getByRole('region',{name:'Quick actions'});await quick.waitFor();
  const policy=await p.evaluate(()=>window.__policy);
  assert.equal(await quick.getByRole('button').count(),policy.daily.length);
  assert.deepEqual(await quick.getByRole('button').locator('b').allTextContents(),policy.daily.map(x=>x.label));
  assert.deepEqual(await p.locator('.sidebar .workspace-group-toggle .nav-label').allTextContents(),policy.groups.map(x=>x.label));
  assert.equal(await p.locator('.workspace-grid details').count(),policy.groups.length);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' dashboard overflow '+width);
  if(width<=650){
   const bottom=p.getByRole('navigation',{name:'Command centre navigation'});assert.equal(await bottom.getByRole('button').count(),4);for(const name of ['Home',...policy.mobile.map(x=>x.label),'More'])assert.equal(await bottom.getByRole('button',{name,exact:true}).count(),1,'accessible mobile button name '+name);await bottom.getByRole('button',{name:'More',exact:true}).click();
   const drawer=p.getByRole('complementary',{name:'Mobile navigation'});await drawer.waitFor();
   assert.equal(await drawer.locator('.mobile-group-toggle').count(),policy.groups.length);for(const group of policy.groups)assert.equal(await drawer.getByRole('button',{name:group.label,exact:true}).count(),1,'accessible workspace group '+group.label);
   await drawer.getByRole('searchbox',{name:'Search modules'}).fill('customer ledger');
   assert.equal(await drawer.getByRole('button',{name:'Customer workspace',exact:true}).count(),Number(policy.tabs.some(x=>x.key==='customerLedger')));
   await drawer.getByRole('button',{name:'Close menu',exact:true}).click();
  }
  // Every quick card really routes through AppShell's guarded selection, without altering any child APIs.
  await quick.getByRole('button').first().click();await p.getByTestId('fixture-module').waitFor();
  assert.equal(await p.getByTestId('fixture-module').textContent(),policy.daily[0].key);
  const navigate=key=>p.evaluate(key=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}})),key);
  await navigate('dashboard');await quick.waitFor();
  if(policy.tabs.length){
   if(width<=650){
    await p.getByRole('navigation',{name:'Command centre navigation'}).getByRole('button',{name:'More',exact:true}).click();
    const drawer=p.getByRole('complementary',{name:'Mobile navigation'});await drawer.getByRole('searchbox',{name:'Search modules'}).fill('customer workspace');await drawer.getByRole('button',{name:'Customer workspace',exact:true}).click();
   }else{
    await p.locator('.sidebar .workspace-group-toggle[title="Customers"]').click();
    await p.locator('.sidebar .workspace-sub-link[title="Customer workspace"]').click();
   }
   await p.getByTestId('fixture-module').waitFor();
   assert.equal(await p.getByTestId('fixture-module').textContent(),policy.tabs[0].key);
   const tabs=p.getByRole('navigation',{name:'Customer workspace'});
   if(policy.tabs.length){
    assert.equal(await tabs.getByRole('button').count(),policy.tabs.length);
    for(const tab of policy.tabs){await tabs.getByRole('button',{name:tab.label,exact:true}).click();await p.getByTestId('fixture-module').filter({hasText:tab.key}).waitFor();assert.equal(await tabs.getByRole('button',{name:tab.label,exact:true}).getAttribute('aria-current'),'page');}
   }else assert.equal(await tabs.count(),0);
  }
  for(const key of ['customers','customerStoreMembers','customerLedger','partnersWorkspace','admin'])if(!policy.allowed.includes(key)){
   const before=await p.locator('.breadcrumb').textContent();await navigate(key);assert.equal(await p.locator('.breadcrumb').textContent(),before);
  }
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' module overflow '+width);await p.close();
  console.log('PASS',role,width,'real shell/daily actions/menu/customer tabs/denied routes');
 }
}finally{await browser?.close();await vite.close();}
