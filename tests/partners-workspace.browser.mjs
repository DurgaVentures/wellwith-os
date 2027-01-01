import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { chromium } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import { canAccessModule } from '../src/permissions/rbac.ts';

assert.equal(canAccessModule('owner', 'partnersWorkspace'), true);
assert.equal(canAccessModule('super_admin', 'partnersWorkspace'), true);
for (const role of ['manager','cashier','telecaller','inventory_manager','accounts','dispatch','hr','marketing',null]) assert.equal(canAccessModule(role, 'partnersWorkspace'), false);
const shell = await readFile(new URL('../src/app/AppShell.svelte', import.meta.url), 'utf8');
assert.match(shell, /partnersWorkspace: \(\) => import\('..\/modules\/partners\/PartnersWorkspace.svelte'\)/);
const navigation = await readFile(new URL('../src/app/workspaceNavigation.ts', import.meta.url), 'utf8');
assert.match(navigation, /key:'partnersWorkspace',label:'Partners',group:'Home & team'/, 'Workspace module is available through mobile navigation');
const modules = `
const now=Date.now(), members=[{uid:'admin',name:'Partner Two',role:'super_admin'},{uid:'owner',name:'Partner One',role:'owner'}];
const entries={discussions:[{id:'a'.repeat(64),kind:'discussions',title:'Partner update',body:'Initial business discussion',authorUid:'owner',authorName:'Partner One',createdAtMs:now,updatedAtMs:now,updatedByName:'Partner One',version:1}],decisions:[],tasks:[]};
const receipts=new Map();let next=0;
window.__calls=[];window.__failOnce=false;window.__deny=false;
export function httpsCallable(functions,name){return async payload=>{
 if(name!=='managePartnersWorkspace')throw Error('Unexpected callable');
 window.__calls.push(structuredClone(payload));
 if(window.__deny)throw Object.assign(Error('Denied'),{code:'functions/permission-denied'});
 if(payload.action==='list')return {data:{entries:structuredClone(entries[payload.kind]),members:payload.kind==='tasks'?members:[],nextCursor:null}};
 if(receipts.has(payload.requestId))return {data:{...receipts.get(payload.requestId),duplicate:true}};
 if(payload.action==='create'){
   const id=(++next).toString(16).padStart(64,'0');
   const entry={id,kind:payload.kind,title:payload.title,body:payload.body,authorUid:'owner',authorName:'Partner One',createdAtMs:Date.now(),updatedAtMs:Date.now(),updatedByName:'Partner One',version:1};
   if(payload.kind==='tasks')Object.assign(entry,{status:'open',assigneeUid:payload.assigneeUid,assigneeName:members.find(m=>m.uid===payload.assigneeUid).name,dueDate:payload.dueDate});
   entries[payload.kind].unshift(entry);receipts.set(payload.requestId,{id,version:1,duplicate:false});
 } else if(payload.action==='updateTask'){
   const entry=entries.tasks.find(x=>x.id===payload.id);if(!entry||entry.version!==payload.version)throw Object.assign(Error('Conflict'),{code:'functions/aborted'});
   Object.assign(entry,{status:payload.status,assigneeUid:payload.assigneeUid,assigneeName:members.find(m=>m.uid===payload.assigneeUid).name,dueDate:payload.dueDate,version:entry.version+1,updatedAtMs:Date.now(),updatedByName:'Partner One'});
   receipts.set(payload.requestId,{id:entry.id,version:entry.version,duplicate:false});
 }
 if(window.__failOnce){window.__failOnce=false;throw Object.assign(Error('Response lost'),{code:'functions/unavailable'})}
 return {data:receipts.get(payload.requestId)};
};}
`;
const port = Number(process.env.PARTNERS_BROWSER_PORT || 5207);
const vite = await createServer({configFile:false,cacheDir:'/tmp/wellwith-partners-vite',server:{host:'127.0.0.1',port,strictPort:true},plugins:[
 {name:'partner-workspace-fixture',enforce:'pre',resolveId(id){if(id==='firebase/functions')return '\0partner-fixture';},load(id){if(id==='\0partner-fixture')return modules;},transform(source,id){
   if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Partners from './modules/partners/PartnersWorkspace.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const role=new URLSearchParams(location.search).get('role')||'owner';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(Partners,{target:document.getElementById('fixture'),props:{readStaffSession:()=>({uid:'owner',role})}});`;
   if(id.endsWith('/services/firebase/client.ts'))return 'export const functions={};';
 }}, svelte()
]});
await vite.listen();
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function pageFor(width,role='owner'){
 const page=await browser.newPage({viewport:{width,height:844}});page.setDefaultTimeout(25000);
 await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await page.goto('http://127.0.0.1:'+port+'/?role='+role,{waitUntil:'domcontentloaded'});return page;
}
async function noOverflow(page,width){
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2), 'Horizontal overflow at '+width);
 const visible=page.locator('.partners-workspace');assert.ok(await visible.evaluate(node=>node.scrollWidth<=node.clientWidth+2), 'Workspace overflow at '+width);
}
try{
 for(const width of [320,390,768,1280]){
  const page=await pageFor(width);
  await page.getByRole('heading',{name:'Partner update'}).waitFor();
  await noOverflow(page,width);
  const tabs=page.getByRole('navigation',{name:'Partners sections'});
  await tabs.getByRole('button',{name:'Decisions'}).click();
  await page.getByRole('heading',{name:'No decisions yet'}).waitFor();
  await page.getByRole('button',{name:'+ Decision',exact:true}).click();
  await page.getByLabel('Title',{exact:true}).fill('Supplier review');
  await page.getByLabel('Details',{exact:true}).fill('Agreed to review the quote.');
  await page.evaluate(()=>window.__failOnce=true);
  await page.getByRole('button',{name:'Save decision'}).click();
  await page.getByRole('button',{name:'Retry same request'}).waitFor();
  await page.getByRole('button',{name:'Retry same request'}).click();
  await page.getByRole('heading',{name:'Supplier review'}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Supplier review'}).count(),1);
  const decisionRequests=await page.evaluate(()=>window.__calls.filter(c=>c.action==='create'&&c.kind==='decisions'));
  assert.equal(decisionRequests.length,2);assert.equal(decisionRequests[0].requestId,decisionRequests[1].requestId);
  await tabs.getByRole('button',{name:'Tasks'}).click();
  await page.getByRole('heading',{name:'No tasks yet'}).waitFor();
  await page.getByRole('button',{name:'+ New task'}).click();
  await page.getByLabel('Title',{exact:true}).fill('Review sales plan');
  await page.getByLabel('Details (optional)',{exact:true}).fill('Coordinate the next exhibition.');
  await page.getByLabel('Assign to',{exact:true}).selectOption('admin');
  await page.getByLabel('Due date',{exact:true}).fill('2027-01-09');
  await page.getByRole('button',{name:'Assign task'}).click();
  const task=page.getByRole('article',{name:'Review sales plan'});
  await task.waitFor();assert.match(await task.innerText(),/Partner Two/);
  await task.getByRole('button',{name:'Edit task'}).click();
  await task.getByLabel('Status',{exact:true}).selectOption('in_progress');
  await task.getByRole('button',{name:'Save task'}).click();
  await task.getByText('In progress',{exact:true}).waitFor();
  await noOverflow(page,width);
  await page.evaluate(()=>window.__deny=true);
  await page.getByRole('button',{name:'Refresh'}).click();
  await page.getByRole('heading',{name:'Private workspace'}).waitFor();
  assert.equal(await page.getByText('Review sales plan',{exact:true}).count(),0);
  await page.close();
 }
 const forbidden=await pageFor(390,'cashier');
 await forbidden.getByRole('heading',{name:'Private workspace'}).waitFor();
 assert.equal(await forbidden.getByRole('navigation',{name:'Partners sections'}).count(),0);
 assert.equal(await forbidden.evaluate(()=>window.__calls.length),0);
 await forbidden.close();
 console.log('PASS: 320/390/768/1280 layouts, verified-role gate, decision idempotency retry, task create/edit and permission revocation.');
}finally{await browser.close();await vite.close();}
