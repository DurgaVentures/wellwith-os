import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {resolve} from 'node:path';
import {svelte} from '@sveltejs/vite-plugin-svelte';
const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');
const chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.DAILY_CLOSING_BROWSER_PORT||5198);
const fixtureId=resolve('src/modules/books/__DailyClosingFixture.svelte');
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
 name:'daily-closing-fixture',enforce:'pre',
 resolveId(id){if(id.endsWith('/__DailyClosingFixture.svelte')||id===fixtureId)return fixtureId;},
 load(id){if(id!==fixtureId)return;return `
<script lang="ts">
 import Dashboard from './DailyClosingDashboard.svelte';
 import {canAccessModule} from '../../permissions/rbac';
 import type {ClosingData} from './dailyClosingView';
 const params=new URLSearchParams(location.search);
 const role=params.get('role')||'owner',scenario=params.get('scenario')||'normal';
 const permitted=canAccessModule(role,'books')&&['owner','super_admin','manager','accounts'].includes(role);
 const shiftStarted=Date.parse('2026-12-26T17:00:00Z'),asOf=Date.parse('2026-12-27T10:00:00Z');
 const current={id:'current',cashierName:'Synthetic active cashier',status:'open',openingCash:100,openedAtClient:new Date(shiftStarted).toISOString()};
 const summary={version:1,shiftId:'current',date:'2026-12-27',shiftStartedAt:shiftStarted,openingCashPaise:10000,shift:{cash:3000,upi:3300,card:1500,bank:2500},today:{cash:1000,upi:2200,card:500,bank:0},pettyCashPaise:1500,pettyCount:1,todayPettyCashPaise:500,expectedCashPaise:11500,otherCashMovements:2,unresolvedPayments:1,businessDayChanged:true,reviewDigest:'a'.repeat(64),asOf};
 const closed={...current,id:'closed',status:'pending_review',cashierName:'Synthetic earlier cashier',openingCash:100,closingCash:110,closedAtClient:new Date(asOf).toISOString(),managerCorrectionReason:'Synthetic correction',managerCorrectionOldCash:115,closingReconciliation:{...summary,shiftId:'closed',observedCashPaise:11500,observedUpiPaise:3200,observedCardPaise:0,variances:{cashPaise:0,upiPaise:-100,cardPaise:-1500}}};
 const legacy={...current,id:'legacy',status:'reviewed',cashierName:'Synthetic legacy cashier',openingCash:110,closingCash:0,closedAtClient:new Date(asOf).toISOString()};
 const undated={...legacy,id:'undated',closedAtClient:'invalid'};
 let data=$state<ClosingData>({viewerUid:'synthetic-owner',control:scenario==='closed'?{status:'closed',activeShiftId:null}:scenario==='unknown'?{status:'open',activeShiftId:'missing'}:{status:'open',activeShiftId:'current'},shifts:[...(scenario!=='closed'?[current]:[]),closed,legacy,undated],expenses:[{data:{cashierShiftId:'closed',reviewStatus:'awaiting_document'}},{data:{cashierShiftId:'closed',reviewStatus:'pending_review'}}],loadedAt:1});
 let reads=0;
 async function readSummary(uid:string,id:string){reads++;sessionStorage.setItem('fixture-reads',JSON.stringify({reads,uid,id}));if(scenario==='error')throw Error('synthetic failure');if(scenario==='malformed')return {...summary,expectedCashPaise:undefined};if(scenario==='stale'){await new Promise<void>(r=>{(window as any).__releaseSummary=r});(window as any).__summaryReturned=true;return summary;}return summary;}
 function refreshBooks(){data={...data,loadedAt:data.loadedAt+1};}
 function swap(){data={viewerUid:'synthetic-other',control:{status:'closed',activeShiftId:null},shifts:[],expenses:[],loadedAt:data.loadedAt+1}}
</script>
{#if permitted}<button onclick={swap}>Fixture switch account</button><Dashboard {data} {readSummary} {refreshBooks}/>{:else}<p>Books access unavailable</p>{/if}
`;},
 transform(source,id){if(id.endsWith('/src/main.ts'))return `import{mount}from'svelte';import Fixture from './modules/books/__DailyClosingFixture.svelte';import './styles/global.css';import './styles/mobile-foundation.css';const target=document.getElementById('app');target.classList.add('page-content');mount(Fixture,{target});`;}
},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
try{
 const open=async(width,role='owner',scenario='normal')=>{const p=await browser.newPage({viewport:{width,height:844},timezoneId:'America/Los_Angeles'});p.setDefaultTimeout(45000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?role='+role+'&scenario='+scenario,{waitUntil:'domcontentloaded',timeout:60000});return p;};
 for(const role of ['owner','super_admin','accounts','manager','cashier','telecaller','inventory_manager','hr','marketing','dispatch']){
  for(const width of [320,390,768,1280]){
   const p=await open(width,role);
   if(!['owner','super_admin','accounts'].includes(role)){await p.getByText('Books access unavailable').waitFor();assert.equal(await p.getByRole('region',{name:'Daily closing dashboard'}).count(),0);assert.equal(await p.evaluate(()=>sessionStorage.getItem('fixture-reads')),null);await p.close();console.log(role,width+'px denied PASS');continue;}
   const dashboard=p.getByRole('region',{name:'Daily closing dashboard'}),current=p.getByRole('article',{name:'Current Store drawer'});
   await current.getByText('₹115.00',{exact:true}).waitFor();
   assert.match(await current.innerText(),/Not submitted/);assert.match(await current.innerText(),/Not checked/);assert.match(await current.innerText(),/2 other cash movements/);assert.match(await current.innerText(),/1 unclear payment records/);assert.match(await current.innerText(),/spans India dates/);
   await current.getByText('Today\'s recorded Store collections',{exact:false}).click();
   assert.match(await current.innerText(),/actual India payment-record timestamps/);
   await p.getByLabel('Closing date',{exact:true}).fill('2026-12-27');
   const saved=p.getByRole('article',{name:'Closing check for Synthetic earlier cashier'}),legacy=p.getByRole('article',{name:'Closing check for Synthetic legacy cashier'});
   await saved.waitFor();assert.match(await saved.innerText(),/Original submitted cash\s*₹115\.00/);assert.match(await saved.innerText(),/Current recorded cash count: ₹110\.00/);assert.match(await saved.innerText(),/UPI recorded \/ checked\s*₹33\.00 \/ ₹32\.00/);assert.match(await saved.innerText(),/Card recorded \/ checked\s*₹15\.00 \/ ₹0\.00/);assert.match(await saved.innerText(),/1 receipt review needed/);
   assert.match(await legacy.innerText(),/Recorded cash count\s*₹0\.00/);assert.match(await legacy.innerText(),/Expected at submission\*\s*Unavailable/);assert.match(await legacy.innerText(),/Electronic checks, paid petty and expected cash unavailable/);
   assert.match(await dashboard.innerText(),/1 closed record\(s\) lack a reliable closing timestamp/);assert.match(await dashboard.innerText(),/not bank settlements/);assert.match(await dashboard.innerText(),/handover floats are not added together/);
   await p.locator('.daily-closing').evaluate(e=>e.scrollIntoView({block:'start'}));
   const geometry=await p.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth,header:document.querySelector('.closing-head').getBoundingClientRect().height,expected:document.querySelector('.metric-grid .highlight').getBoundingClientRect().bottom}));
   assert.ok(geometry.scroll<=geometry.width+2,JSON.stringify(geometry));assert.ok(geometry.header<=80,JSON.stringify(geometry));assert.ok(geometry.expected>0&&geometry.expected<844,JSON.stringify(geometry));
   assert.deepEqual(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-reads'))),{reads:1,uid:'synthetic-owner',id:'current'});
   await current.getByRole('button',{name:/Check current drawer/}).click();await current.getByText('₹115.00',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>JSON.parse(sessionStorage.getItem('fixture-reads')).reads),2);
   if(process.env.DAILY_CLOSING_SCREENSHOT_DIR)await p.screenshot({path:process.env.DAILY_CLOSING_SCREENSHOT_DIR+'/closing-'+role+'-'+width+'.png',fullPage:true});
   await p.close();console.log(role,width+'px',JSON.stringify(geometry));
  }
 }
 for(const scenario of ['closed','unknown','error','malformed','stale']){
   const p=await open(390,'owner',scenario);
   const current=p.getByRole('article',{name:'Current Store drawer'});
   if(scenario==='closed')await current.getByText('No open drawer',{exact:false}).waitFor();
   if(scenario==='unknown')await current.getByText('Current drawer state could not be verified',{exact:false}).waitFor();
   if(scenario==='error'||scenario==='malformed'){await current.getByText('Current summary unavailable',{exact:false}).waitFor();assert.doesNotMatch(await current.innerText(),/₹115\.00/);}
   if(scenario==='stale'){await current.getByText('Loading current drawer summary',{exact:false}).waitFor();await p.waitForFunction(()=>typeof window.__releaseSummary==='function');await p.getByRole('button',{name:'Fixture switch account'}).click();await current.getByText('No open drawer',{exact:false}).waitFor();await p.evaluate(()=>window.__releaseSummary());await p.waitForFunction(()=>window.__summaryReturned===true);await p.evaluate(()=>new Promise(requestAnimationFrame));assert.doesNotMatch(await p.locator('.daily-closing').innerText(),/Synthetic active cashier|Synthetic earlier cashier|₹115\.00/);}
   if(scenario==='closed'||scenario==='unknown')assert.equal(await p.evaluate(()=>sessionStorage.getItem('fixture-reads')),null);
   await p.close();console.log('Scenario',scenario,'PASS');
 }
}finally{await browser.close();await vite.close();}
