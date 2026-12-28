import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const baseline=process.env.REPORTS_BASELINE_SOURCE?await readFile(process.env.REPORTS_BASELINE_SOURCE,'utf8'):'';
const port=5195,base='http://127.0.0.1:'+port;
const mock=`
const now=new Date(),today=now.toISOString().slice(0,10),sale={id:'s1',saleDate:today,invoiceNo:'INV-SYNTHETIC',channel:'store',status:'completed',total:500,paidAmount:500,items:[{productId:'p',productName:'Fixture bottle',quantity:1,lineTotal:500,gstRate:0}],sourceLeadAssignedToUid:'staff'};
const lead={id:'l1',leadNo:'LD-SYNTHETIC',name:'Synthetic lead',mobile:'9000000000',source:'Store',stage:'converted',assignedTo:'Fixture staff',assignedToUid:'staff',createdAt:today};
export const collection=(_db,...p)=>p.join('/');export const doc=collection;export const limit=n=>n;export const query=(ref,n)=>({ref,n});
export const getDoc=async ref=>{window.__calls.push('profile');return{metadata:{fromCache:window.__mode==='profile-cache',hasPendingWrites:false},exists:()=>true,data:()=>({role:window.__role,status:'active'})};};
export const getDocFromServer=getDoc;
export const getDocs=async q=>{const name=q.ref||q;window.__calls.push(name);if(name==='leads'&&window.__mode==='deny')throw Object.assign(Error('Synthetic CRM denied'),{code:'permission-denied'});if(name==='leads'&&window.__mode==='delay')await new Promise(r=>window.__releaseLead=r);const data=name==='sales'?[sale]:name==='leads'?(window.__mode==='cap'?Array.from({length:5000},(_,i)=>({...lead,id:'l'+i})): [lead]):[];return{metadata:{fromCache:window.__mode==='lead-cache'&&name==='leads',hasPendingWrites:false},docs:data.map(d=>({id:d.id,data:()=>d}))};};
export const getDocsFromServer=getDocs;
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'reports-crm-fixture',enforce:'pre',resolveId(id){if(id==='firebase/firestore')return '\0reports-data';},load(id){if(id==='\0reports-data')return mock;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import {createSubscriber} from 'svelte/reactivity';import Reports from './modules/reports/ReportsAnalytics.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';const subscribe=createSubscriber(update=>{window.addEventListener('fixture-session',update);return()=>window.removeEventListener('fixture-session',update)});const reader=()=>{subscribe();return window.__session;};window.__setRole=(role)=>{window.__role=role;window.__session=role?Object.freeze({uid:'fixture',role}):null;window.dispatchEvent(new Event('fixture-session'));};document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(Reports,{target:document.getElementById('fixture'),props:${baseline?'{}':"new URLSearchParams(location.search).has('standalone')?{}:{readStaffSession:reader}"}});`;
 if(id.endsWith('/services/firebase/client.ts'))return 'export const auth={currentUser:{uid:"fixture"}},db={},functions={};';
 if(id.endsWith('/services/firebase/componentAuth.ts'))return 'export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return()=>{};}';
 if(baseline&&id.endsWith('/modules/reports/ReportsAnalytics.svelte'))return baseline;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
async function page(width,role,mode='normal',suffix=''){const p=await browser.newPage({viewport:{width,height:844},acceptDownloads:true});p.setDefaultTimeout(45000);p.setDefaultNavigationTimeout(60000);await p.addInitScript(({role,mode})=>{window.__role=role;window.__mode=mode;window.__calls=[];window.__session=Object.freeze({uid:'fixture',role});},{role,mode});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto(base+suffix);return p;}
const calls=p=>p.evaluate(()=>window.__calls.slice());
async function fit(p,width){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),width+' overflow');}
async function csv(p,name,pattern){const promise=p.waitForEvent('download');await p.getByRole('button',{name,exact:true}).click();const d=await promise;assert.match(await readFile(await d.path(),'utf8'),pattern);}
try{
 for(const width of [320,390,768,1280]){
  for(const role of ['owner','super_admin','manager','accounts']){
   const p=await page(width,role);await p.getByRole('navigation',{name:'Reporting sections'}).waitFor();await fit(p,width);const initial=await calls(p),payroll=['owner','super_admin'].includes(role),crm=role!=='accounts';
   assert.equal(initial.length,12+Number(payroll)+Number(baseline&&crm));assert.equal(initial.includes('hrRecords'),payroll);assert.equal(initial.includes('leads'),Boolean(baseline&&crm));
   if(!baseline){
    await csv(p,'Export summary CSV',/Gross sales.*500/);await p.getByRole('button',{name:'Sales & products'}).click();await csv(p,'Export sales CSV',/INV-SYNTHETIC/);assert.deepEqual(await calls(p),initial);
    assert.equal(await p.getByRole('button',{name:'CRM performance'}).count(),Number(crm));
    if(crm){
     await p.getByRole('button',{name:'CRM performance'}).click();await p.getByText('CRM summary',{exact:true}).waitFor();assert.equal((await calls(p)).filter(x=>x==='leads').length,1);await csv(p,'Export crm CSV',/LD-SYNTHETIC/);const from=p.getByLabel('From date'),original=await from.inputValue();await from.fill('2099-01-01');await p.getByLabel('To date').fill('2099-01-02');const emptyDownload=p.waitForEvent('download');await p.getByRole('button',{name:'Export crm CSV'}).click();assert.doesNotMatch(await readFile(await(await emptyDownload).path(),'utf8'),/LD-SYNTHETIC/);await p.getByRole('button',{name:'This month',exact:true}).click();assert.equal(await from.inputValue(),original);assert.equal((await calls(p)).filter(x=>x==='leads').length,1);
     await p.getByRole('button',{name:/Telecaller/}).click();await p.getByText('Fixture staff',{exact:true}).waitFor();await p.getByRole('button',{name:'Overview',exact:true}).click();await p.getByRole('button',{name:'CRM performance'}).click();assert.equal((await calls(p)).filter(x=>x==='leads').length,1);
     await p.getByRole('button',{name:'↻ Refresh',exact:true}).click();await p.getByRole('button',{name:'Export crm CSV'}).waitFor();await p.waitForFunction(()=>window.__calls.filter(x=>x==='leads').length===2);await fit(p,width);
    }
   }
   console.log(width+'px '+role+' '+(baseline?'original':'candidate')+' initial reads='+initial.length);await p.close();
  }
 }
 if(!baseline){
  const denied=await page(390,'owner','deny');await denied.getByRole('navigation',{name:'Reporting sections'}).waitFor();await denied.getByRole('button',{name:'CRM performance'}).click();await denied.getByText('Synthetic CRM denied',{exact:true}).waitFor();assert.ok(await denied.getByRole('button',{name:'Export crm CSV'}).isDisabled());assert.equal(await denied.getByText('CRM summary',{exact:true}).count(),0);await denied.evaluate(()=>window.__mode='normal');await denied.getByRole('button',{name:'Retry CRM report'}).click();await denied.getByText('CRM summary',{exact:true}).waitFor();await denied.close();
  const cap=await page(390,'owner','cap');await cap.getByRole('navigation',{name:'Reporting sections'}).waitFor();await cap.getByRole('button',{name:'CRM performance'}).click();await cap.getByText('LIMITED SOURCE COVERAGE',{exact:true}).waitFor();assert.ok(await cap.getByRole('button',{name:'Export crm CSV'}).isDisabled());await cap.close();
  for(const mode of ['profile-cache','lead-cache']){const p=await page(390,'owner',mode);if(mode==='profile-cache'){await p.getByText(/Verified active Reports/).waitFor();assert.deepEqual(await calls(p),['profile']);}else{await p.getByRole('navigation',{name:'Reporting sections'}).waitFor();await p.getByRole('button',{name:'CRM performance'}).click();await p.getByText(/Current server lead records could not be confirmed/).waitFor();assert.ok(await p.getByRole('button',{name:'Export crm CSV'}).isDisabled());}await p.close();}
  const stale=await page(390,'owner','delay');await stale.getByRole('navigation',{name:'Reporting sections'}).waitFor();await stale.getByRole('button',{name:'CRM performance'}).click();await stale.waitForFunction(()=>typeof window.__releaseLead==='function');await stale.evaluate(()=>window.__setRole('accounts'));await stale.getByRole('navigation',{name:'Reporting sections'}).waitFor();await stale.evaluate(()=>window.__releaseLead());await stale.waitForTimeout(100);assert.equal(await stale.getByRole('button',{name:'CRM performance'}).count(),0);assert.equal(await stale.getByText('Synthetic lead',{exact:true}).count(),0);await stale.close();
  const offline=await page(390,'owner');await offline.getByRole('navigation',{name:'Reporting sections'}).waitFor();await offline.evaluate(()=>window.dispatchEvent(new Event('offline')));await offline.getByText(/Connect online and refresh/).waitFor();assert.equal(await offline.getByRole('button',{name:'CRM performance'}).count(),0);assert.equal((await calls(offline)).filter(x=>x==='leads').length,0);await offline.close();
  const fallback=await page(390,'owner','delay','/?standalone=1');await fallback.getByRole('navigation',{name:'Reporting sections'}).waitFor();assert.equal((await calls(fallback)).length,13);await fallback.getByRole('button',{name:'CRM performance'}).click();await fallback.waitForFunction(()=>typeof window.__releaseLead==='function');await fallback.evaluate(()=>{window.__role='accounts';window.__releaseLead();});await fallback.getByText('CRM reporting access changed. Refresh reports.',{exact:true}).waitFor();assert.ok(await fallback.getByRole('button',{name:'Export crm CSV'}).isDisabled());assert.equal(await fallback.getByText('CRM summary',{exact:true}).count(),0);assert.equal((await calls(fallback)).filter(x=>x==='profile').length,3);await fallback.close();
  console.log('CRM denial/retry, cap/export, cache denial, same-UID role loss, offline and standalone post-read proof all passed');
 }
}finally{await browser.close();await vite.close();}
