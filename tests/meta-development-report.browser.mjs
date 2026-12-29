import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {execFileSync} from 'node:child_process';
import {writeFileSync,unlinkSync,mkdirSync} from 'node:fs';
const orig='src/modules/marketing/MarketingOriginal.svelte';
const base=process.env.META_BASE;if(!/^[a-f0-9]{40}$/.test(base||''))throw Error('Exact base SHA required');
writeFileSync(orig,execFileSync('git',['show',base+':src/modules/marketing/Marketing.svelte']));
mkdirSync('meta-ui-proof',{recursive:true});
import {syntheticReport} from '../src/modules/marketing/metaDevelopmentReport.mjs';
const v={
auth:"export const onAuthStateChanged=(a,cb)=>{window.__switchUser=()=>{a.currentUser={uid:'other'};cb(a.currentUser)};queueMicrotask(()=>cb({uid:'fixture'}));return ()=>{}}",
db:"const role=()=>new URLSearchParams(location.search).get('role')||'owner'; const profile=()=>({exists:()=>true,data:()=>({role:role(),status:'active'})});export const getDoc=async()=>profile();export const getDocFromServer=async()=>{if(location.search.includes('async-switch')){await new Promise(r=>setTimeout(r,300));}const f=profile();return {...f,metadata:{fromCache:location.search.includes('cached'),hasPendingWrites:location.search.includes('pending')},data:()=>({role:location.search.includes('denied')?'marketing':role(),status:'active'})}};export const doc=(_,...p)=>p;export const collection=(_,...p)=>p;export const where=(...p)=>p;export const query=(...p)=>p;export const getDocs=async p=>p[0]==='marketingCampaigns'?{docs:[{id:'sample',data:()=>({name:'Synthetic original campaign',campaignCode:'TEST-1',platform:'Meta Ads',status:'active',spend:125,impressions:500,clicks:10,resultMetric:'clicks',startDate:'2026-01-01'})}],size:1}:{docs:[],size:0};",
functions:"export const httpsCallable=()=>async()=>{window.__writes=(window.__writes||0)+1;throw Error('Unexpected write')}",
client:"export const auth={currentUser:{uid:'fixture'}};export const db={};export const functions={};",
rbac:"export const canAccessModule=()=>true;"};
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5197,strictPort:true},plugins:[{name:'mock',enforce:'pre',resolveId(id){const key=({'firebase/auth':'auth','firebase/firestore':'db','firebase/functions':'functions','../../services/firebase/client':'client','../../permissions/rbac':'rbac'})[id];if(key)return '\0virtual:'+key;},load(id){return v[id.replace(/^\0virtual:/,'')]??null;},transform(_s,id){if(id.endsWith('/src/main.ts')||id.endsWith('/src/main.js'))return "import {mount} from 'svelte';import Marketing from './modules/marketing/Marketing.svelte';import Original from './modules/marketing/MarketingOriginal.svelte';import './styles/global.css';mount(location.search.includes('before')?Original:Marketing,{target:document.getElementById('app')});";}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']});
try{for(const width of [320,390,768,1280]){
 const page=await browser.newPage({viewport:{width,height:844}});await page.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());page.on('pageerror',console.log);
 await page.goto('http://127.0.0.1:5197/?before');await page.getByText('Synthetic original campaign',{exact:true}).first().waitFor();const before=await page.locator('.metric-grid').allTextContents();await page.screenshot({path:'meta-ui-proof/before-'+width+'.png'});
 await page.goto('http://127.0.0.1:5197/');await page.getByText('Synthetic original campaign',{exact:true}).first().waitFor();assert.deepEqual(await page.locator('.metric-grid').allTextContents(),before);
 await page.getByRole('button',{name:'Meta reports · Development'}).click();await page.getByRole('button',{name:'Load sample'}).click();await page.getByText('Synthetic sample · fictional data').waitFor();assert.ok(await page.getByText('₹250',{exact:true}).first().isVisible());
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'overflow '+width);await page.screenshot({path:'meta-ui-proof/after-'+width+'.png'});
 await page.getByRole('button',{name:'Import another report'}).click();const f=syntheticReport('campaign');await page.getByLabel('From',{exact:true}).fill(f.start);await page.getByLabel('To',{exact:true}).fill(f.end);await page.getByLabel('Account daily JSON').fill(f.accountRaw);await page.getByLabel('Selected level daily JSON').fill(f.detailRaw);await page.getByRole('checkbox',{name:/Both reports/}).check();await page.getByRole('button',{name:'Check actual report'}).click();await page.getByText('Imported report · not live verified').waitFor();assert.equal(await page.getByLabel('Account daily JSON').count(),0);assert.equal(await page.getByLabel('Selected level daily JSON').count(),0);await page.getByRole('button',{name:'Import another report'}).click();assert.equal(await page.getByLabel('Account daily JSON').inputValue(),'');assert.equal(await page.getByLabel('Selected level daily JSON').inputValue(),'');assert.equal(await page.getByText('Imported report · not live verified').count(),1);
 assert.equal(await page.evaluate(()=>window.__writes||0),0);await page.getByRole('button',{name:'Close Meta reports'}).click();await page.getByRole('button',{name:'Meta reports · Development'}).click();assert.equal(await page.getByText('Imported report · not live verified').count(),0);
 await page.goto('http://127.0.0.1:5197/?role=marketing');await page.getByText('Synthetic original campaign',{exact:true}).first().waitFor();assert.equal(await page.getByRole('button',{name:'Meta reports · Development'}).count(),0);await page.close();
 for(const mode of ['?role=super_admin','?denied','?pending','?cached','?async-switch']){
  const q=await browser.newPage({viewport:{width,height:844}});await q.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await q.goto('http://127.0.0.1:5197/'+mode);
  await q.getByRole('button',{name:'Meta reports · Development'}).click();
  if(mode.includes('super_admin'))await q.getByRole('region',{name:'Meta development reporting'}).waitFor();
  else if(mode.includes('async-switch')){await q.evaluate(()=>window.__switchUser());await q.waitForTimeout(400);assert.equal(await q.getByRole('region',{name:'Meta development reporting'}).count(),0);}
  else {await q.getByText('Active Owner or Super Admin access required.').waitFor();assert.equal(await q.getByRole('region',{name:'Meta development reporting'}).count(),0);}
  assert.equal(await q.evaluate(()=>window.__writes||0),0);await q.close();
 }
 console.log('PASS '+width+'px existing metrics unchanged, sample/import, role denial, no writes, no overflow');}
}finally{await browser.close();await vite.close();unlinkSync(orig);}