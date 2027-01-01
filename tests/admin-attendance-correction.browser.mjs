import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const shell=readFileSync('src/app/AppShell.svelte','utf8');
assert(shell.includes("lunchAdmin: () => import('../modules/hr/LunchAdministration.svelte')"));
assert(readFileSync('src/app/workspaceNavigation.ts','utf8').includes("key:'lunchAdmin',label:'Attendance & lunch',group:'Home & team'"));
const roleCode="new URLSearchParams(location.search).get('role')||'super_admin'";
const source={
 'virtual:att-firestore':`export const doc=(_,...p)=>p;export const collection=(_,...p)=>p;export const query=(...p)=>p;export const where=(...p)=>p;export const getDocFromServer=async()=>({exists:()=>true,data:()=>({role:${roleCode},status:'active'})});export const getDocsFromServer=async()=>({docs:[{id:'emp-demo',data:()=>({name:'Synthetic Employee',employeeCode:'E001'})}]});`,
 'virtual:att-functions':`window.__calls=[];export const httpsCallable=()=>async data=>{window.__calls.push(JSON.parse(JSON.stringify(data)));if(data.action==='reviewAdminAttendanceCorrection'){if(location.search.includes('locked'))throw Error('Attendance period is locked. Reopen through existing workflow.');return {data:{action:'review',employeeId:data.employeeId,date:data.date,expected:'a'.repeat(64),employeeName:'Synthetic Employee',employeeCode:'E001',auditSummary:{attendanceCount:1,lunchLastCorrectionId:'test'},rawPunch:{checkIn:'09:00',checkOut:'17:00',status:'completed'},effectiveAttendance:{status:'Present',checkIn:'09:00',checkOut:'17:00',remarks:''},punchSupported:true,actualLunch:{startTime:'13:00',endTime:'13:30',status:'completed',allowanceMinutes:60},lunchSupported:true,defaultAllowanceMinutes:90}};}if(location.search.includes('stale'))throw Object.assign(Error('Attendance changed since review.'),{details:{notApplied:true}});if(window.__calls.filter(x=>x.action==='saveAdminAttendanceCorrection').length===1)throw Error('Synthetic lost response');return {data:{action:'corrected',requestId:data.requestId,replayed:true,attendanceAuditId:'audit-test',lunchAuditId:'lunch-test'}};};`
};
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5189,strictPort:true},plugins:[{name:'attendance-correction-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/firestore')return '\0virtual:att-firestore';if(id==='firebase/functions')return '\0virtual:att-functions';},
 load(id){return source[id.replace(/^\0/,'')]??null;},
 transform(_source,id){
  if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Admin from './modules/hr/LunchAdministration.svelte';import './styles/global.css';mount(Admin,{target:document.getElementById('app')});";
  if(id.endsWith('/src/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture-user'}};export const db={};export const functions={};";
  if(id.endsWith('/src/services/firebase/componentAuth.ts'))return "export function observeComponentAuth(_auth,cb){queueMicrotask(()=>cb({uid:'fixture-user'}));return ()=>{};}";
 }},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5189/');await p.getByRole('heading',{name:'Staff attendance',exact:true}).waitFor();
  await p.getByLabel('Employee',{exact:true}).selectOption('emp-demo');
  await p.getByLabel('Date',{exact:true}).fill('2026-01-12');await p.getByRole('button',{name:'View attendance'}).click();
  await p.getByRole('heading',{name:'Synthetic Employee'}).waitFor();
  await p.getByText('Original and effective records').click();assert.match(await p.locator('.detail-grid').innerText(),/Allowance at session: 60 min/);assert.match(await p.locator('.detail-grid').innerText(),/Current default allowance: 90 min/);assert.match(await p.locator('.detail-grid').innerText(),/1 punch\/status correction/);
  await p.getByText('Original and effective records').click();await p.getByRole('button',{name:'Edit attendance'}).click();
  await p.getByLabel('Status',{exact:true}).selectOption('Half day');await p.getByLabel('Check-in',{exact:true}).fill('09:15');
  await p.getByLabel('Lunch end',{exact:true}).fill('13:40');await p.getByLabel('Remarks',{exact:true}).fill('Verified sample');
  assert.equal(await p.getByRole('button',{name:'Save audited correction'}).isDisabled(),true);
  await p.getByLabel('Reason for correction',{exact:true}).fill('Verified correction reason');
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);
  await p.getByRole('button',{name:'Save audited correction'}).click();await p.getByText('Saved correction awaiting confirmation').waitFor();
  await p.getByRole('button',{name:'Confirm saved correction'}).click();await p.getByText('Correction saved and audited.',{exact:false}).waitFor();
  const calls=await p.evaluate(()=>window.__calls);assert.equal(calls.length,3);assert.deepEqual(calls[1],calls[2]);assert.deepEqual(calls[1].attendance,{status:'Half day',checkIn:'09:15',checkOut:'17:00',remarks:'Verified sample'});assert.deepEqual(calls[1].lunch,{startTime:'13:00',endTime:'13:40'});
  await p.close();
  for(const mode of ['?role=owner','?locked=1','?stale=1']){
   const q=await browser.newPage({viewport:{width,height:844}});await q.goto('http://127.0.0.1:5189/'+mode);
   if(mode.includes('owner')){await q.getByText('Only active Super Admin can use this page.').waitFor();assert.equal(await q.getByRole('button',{name:'View attendance'}).count(),0);assert.deepEqual(await q.evaluate(()=>window.__calls),[]);}
   else{
    await q.getByLabel('Employee',{exact:true}).selectOption('emp-demo');await q.getByLabel('Date',{exact:true}).fill('2026-01-12');await q.getByRole('button',{name:'View attendance'}).click();
    if(mode.includes('locked')){await q.getByText('Attendance period is locked.',{exact:false}).waitFor();assert.equal(await q.getByRole('button',{name:'Edit attendance'}).count(),0);}
    else{await q.getByRole('button',{name:'Edit attendance'}).click();await q.getByLabel('Check-in',{exact:true}).fill('09:20');await q.getByLabel('Reason for correction',{exact:true}).fill('Verified sample reason');await q.getByRole('button',{name:'Save audited correction'}).click();await q.getByText('Attendance changed since review.').waitFor();assert.equal(await q.getByRole('button',{name:'Confirm saved correction'}).count(),0);}
   }
   await q.close();
  }
  console.log('PASS',width,'actual Svelte admin view, original/effective, allowance, lost response exact retry, denied, stale, locked, no overflow');
 }
}finally{await browser.close();await vite.close();}
