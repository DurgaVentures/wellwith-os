import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5197,base='http://127.0.0.1:'+port;
const fake=`
const root={uid:'fixture',displayName:'Root Fixture',email:'root@example.invalid',role:'super_admin',status:'active'};
const staff={uid:'staff',displayName:'Fixture Cashier',email:'staff@example.invalid',role:'cashier',status:'active',phone:'',department:'Store',lastAdminAuditId:''};
const role=()=>new URLSearchParams(location.search).get('role')||'super_admin';
export const doc=(_db,...p)=>p.join('/');export const collection=doc;export const limit=n=>n;export const query=ref=>ref;
export const getDoc=async()=>({exists:()=>true,data:()=>({...root,role:role(),status:location.search.includes('inactive')?'inactive':'active'})});
export const getDocs=async(ref)=>{window.__reads.push(ref);const records=ref==='users'?[root,staff]:ref==='auditLogs'?[{id:'audit',action:'profile_edit',entityLabel:'Fixture Cashier',actorName:'Root Fixture',summary:'Fixture audit',createdAt:{seconds:1730000000}}]:[];return{docs:records.map((d,i)=>({id:d.uid||d.id||String(i),data:()=>d}))};};
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{};};
export const httpsCallable=(_fn,name)=>async p=>{window.__calls.push({name,p});if(name==='manageQrCodes'&&p.action==='list')return{data:{records:[],nextCursor:null}};if(name==='manageStaffProfiles'){if(window.__calls.filter(c=>c.name===name).length===1)throw Error('Fixture lost response');return{data:{saved:true,replayed:true}};}throw Error('Unexpected callable');};`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'centre-fixture',enforce:'pre',resolveId(id){if(['firebase/auth','firebase/firestore','firebase/functions'].includes(id))return '\0centre-fake';},load(id){if(id==='\0centre-fake')return fake;},transform(_,id){if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Admin from './modules/administration/SuperAdmin.svelte';import {getRoleModules} from './permissions/rbac';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';window.__expectedModules=getRoleModules;window.__navigation=[];window.addEventListener('wellwith:navigate-module',e=>window.__navigation.push(e.detail));document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(Admin,{target:document.getElementById('fixture')});`;if(id.endsWith('/services/firebase/client.ts'))return 'export const auth={currentUser:{uid:"fixture"}},db={},functions={},hasConfig=true;';}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function page(width,suffix=''){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);p.on("pageerror",e=>console.log("Fixture error:",e.message));await p.addInitScript(()=>{window.__reads=[];window.__calls=[];});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(base+'/?'+suffix);return p;}
async function fit(p,tag){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),tag+' horizontal overflow');}
async function open(p,name){await p.getByRole('navigation',{name:'Control Centre sections'}).getByRole('button',{name:new RegExp('^'+name)}).click();}
try{
 for(const width of [320,390,768,1280]){
  const p=await page(width);
  await p.getByRole('heading',{name:'Owner Control Centre'}).waitFor();await p.locator('.sa-profile-card').first().waitFor();
  const nav=p.getByRole('navigation',{name:'Control Centre sections'});assert.equal(await nav.getByRole('button').count(),6);
  const box=await nav.boundingBox();assert.ok(box.y+box.height<500,'navigation too tall');for(const button of await nav.getByRole('button').all()){const b=await button.boundingBox();assert.ok(b.height>=44,'touch target');}
  await fit(p,width+' staff');const cards=p.locator('.sa-profile-card');assert.equal(await cards.count(),2);assert.equal(await cards.filter({hasText:'Root Fixture'}).getByRole('button',{name:/Manage/}).count(),0);
  await p.getByLabel('Search users').fill('Fixture Cashier');assert.equal(await cards.count(),1);await p.getByLabel('Search users').fill('');
  await p.getByRole('button',{name:'Manage Fixture Cashier'}).click();await p.getByRole('heading',{name:'Manage Fixture Cashier'}).waitFor();
  await p.getByRole('button',{name:'Cancel',exact:true}).click();
  await p.getByRole('button',{name:'+ Link existing user',exact:true}).click();await p.getByLabel('Firebase Authentication UID *').waitFor();await p.getByRole('button',{name:'Clear form'}).click();
  await open(p,'Module Manager');await p.getByLabel('Standard role').selectOption('cashier');let count=await p.evaluate(()=>window.__expectedModules('cashier').length);assert.equal(await p.locator('.centre-module-access').count(),count);
  assert.equal(await p.locator('.centre-module-access').filter({hasText:'Super Admin'}).count(),0);await p.getByLabel('Standard role').selectOption('super_admin');count=await p.evaluate(()=>window.__expectedModules('super_admin').length);assert.equal(await p.locator('.centre-module-access').count(),count);
  await p.getByLabel('Find module').fill('Super Admin');assert.equal(await p.locator('.centre-module-access').count(),1);await fit(p,width+' roles');
  const search=p.getByRole('searchbox',{name:'Search Control Centre'});await search.fill('warehouse');const res=p.getByRole('region',{name:'Control Centre search results'});await res.getByRole('button',{name:/Warehouse settings/}).focus();await p.keyboard.press('Enter');assert.deepEqual(await p.evaluate(()=>window.__navigation.at(-1)),{key:'settings'});
  for(const section of ['Business Settings','Automation Centre','Integrations','Security & Audit']){await open(p,section);await fit(p,width+' '+section);}
  await open(p,'Automation Centre');await p.getByRole('button',{name:/^WhatsApp workflows/}).click();assert.deepEqual(await p.evaluate(()=>window.__navigation.at(-1)),{key:'whatsapp'});
  await open(p,'Security & Audit');await p.getByRole('heading',{name:'Administrative audit log'}).waitFor();await p.getByLabel('Search administrative audit').fill('Fixture Cashier');assert.equal(await p.locator('.sa-table tbody tr').count(),1);
  await p.getByRole('button',{name:'QR Code',exact:true}).click();await p.getByRole('region',{name:'QR Code manager'}).waitFor();await fit(p,width+' QR');
  await open(p,'Staff & Access');await p.getByRole('button',{name:'Manage Fixture Cashier'}).click();await p.getByLabel('Display name',{exact:true}).fill('Fixture Changed');await p.getByRole('button',{name:'Save user changes'}).click();await p.getByRole('button',{name:'Retry exact user changes'}).waitFor();assert.ok(await nav.getByRole('button',{name:/Module Manager/}).isDisabled());await p.getByRole('button',{name:'Retry exact user changes'}).click();await p.getByText(/User profile updated and audit recorded/).waitFor();const calls=await p.evaluate(()=>window.__calls.filter(c=>c.name==='manageStaffProfiles'));assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);await p.close();
  for(const suffix of ['role=owner','role=cashier','role=manager','inactive=1']){const denied=await page(width,suffix);await denied.getByText('Super Admin access required',{exact:true}).waitFor();assert.equal(await denied.getByRole('navigation',{name:'Control Centre sections'}).count(),0);assert.deepEqual(await denied.evaluate(()=>window.__reads),[]);assert.deepEqual(await denied.evaluate(()=>window.__calls),[]);await denied.close();}
  console.log(width+'px: all six actual Super Admin sections, search/keyboard navigation, role matrix, protected profiles, exact retry lock, QR availability, owner/manager/cashier/inactive denial');
 }
}finally{await browser.close();await vite.close();}
