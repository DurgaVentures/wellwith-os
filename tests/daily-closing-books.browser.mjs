import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core'),chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.DAILY_CLOSING_BOOKS_PORT||5207);
const fixture=`
const params=new URLSearchParams(location.search),role=params.get('role')||'owner',scenario=params.get('scenario')||'normal';
export const app={},auth={currentUser:{uid:'fixture',displayName:'Synthetic owner'}},db={},functions={},hasConfig=true;
const callbacks=new Set();
window.__switch=(uid,role)=>{window.__nextRole=role;auth.currentUser=uid?{uid,displayName:'Synthetic account'}:null;for(const cb of callbacks)cb(auth.currentUser);};
export function onAuthStateChanged(_auth,cb){callbacks.add(cb);queueMicrotask(()=>cb(auth.currentUser));return ()=>callbacks.delete(cb);}
const asOf=Date.parse('2026-12-27T10:00:00Z'),started=Date.parse('2026-12-26T17:00:00Z');
const summary={version:1,shiftId:'current',date:'2026-12-27',shiftStartedAt:started,openingCashPaise:10000,shift:{cash:3000,upi:3300,card:1500,bank:2500},today:{cash:1000,upi:2200,card:500,bank:0},pettyCashPaise:1500,pettyCount:1,todayPettyCashPaise:500,expectedCashPaise:11500,otherCashMovements:2,unresolvedPayments:1,businessDayChanged:true,reviewDigest:'a'.repeat(64),asOf};
const current={id:'current',cashierUid:'another-cashier',cashierName:'Synthetic active cashier',status:'open',openingCash:100,openedAtClient:new Date(started).toISOString()};
const previous={...current,id:'closed',status:'pending_review',cashierName:'Synthetic previously closed cashier',closingCash:110,closedAtClient:new Date(asOf).toISOString(),lastManagerEventId:'synthetic-correction',managerCorrectionReason:'Synthetic correction',managerCorrectionOldCash:115,closingReconciliation:{...summary,shiftId:'closed',observedCashPaise:11500,observedUpiPaise:3200,observedCardPaise:0,variances:{cashPaise:0,upiPaise:-100,cardPaise:-1500}}};
const automatic={...current,id:'automatic',status:'auto_closed',cashierName:'Synthetic automatic cashier',closingCash:115,openedAtClient:new Date(asOf-3600000).toISOString(),closedBy:current.cashierUid,closedAt:{toDate:()=>new Date(asOf)},closedAtClient:new Date(asOf).toISOString(),closingReconciliation:{...summary,shiftId:'automatic',shiftStartedAt:asOf-3600000,businessDayChanged:false,otherCashMovements:0,unresolvedPayments:0,shift:{...summary.shift,bank:0},observedCashPaise:11500,observedUpiPaise:3300,observedCardPaise:1500,variances:{cashPaise:0,upiPaise:0,cardPaise:0}},automaticCounterReview:{version:1,scope:'store_drawer_checks',outcome:'balanced',reviewDigest:summary.reviewDigest,reasons:[],unclearSourceCount:0,bankSettlementVerified:false}};
const invalidAutomatic={...automatic,id:'invalid-auto',cashierName:'Synthetic incomplete automatic cashier',automaticCounterReview:undefined,closingReconciliation:{...automatic.closingReconciliation,shiftId:'invalid-auto'}};
const legacy={...current,id:'legacy',status:'reviewed',cashierName:'Synthetic legacy cashier',openingCash:110,closingCash:0,closedAtClient:new Date(asOf).toISOString()};
const expoOpen={...current,id:'karavali-open',eventId:'karavali-event',cashierName:'Synthetic Karavali open cashier'};
const expoClosed={...automatic,id:'karavali-closed',eventId:'karavali-event',cashierName:'Synthetic Karavali closed cashier',closingReconciliation:{...automatic.closingReconciliation,shiftId:'karavali-closed',observedUpiPaise:389000,shift:{...automatic.closingReconciliation.shift,upi:389000}},automaticCounterReview:{...automatic.automaticCounterReview,scope:'exhibition_drawer_checks'}};
const expoPending={...previous,id:'chik-pending',eventId:'chik-event',cashierName:'Synthetic Chikmagalur pending cashier'};
const malformedScope={...current,id:'malformed-scope',eventId:null,cashierName:'Synthetic malformed drawer'};
const expense={id:'expense',expenseNo:'SYNTHETIC',expenseDate:'2026-12-27',category:'Miscellaneous',description:'Synthetic counter expense',totalAmount:15,paidAmount:15,paymentMode:'Cash',paymentStatus:'paid',cashierShiftId:'closed',recordedFrom:'cashier_shift',reviewStatus:'awaiting_document'};
const expoExpense={...expense,id:'expo-expense',expenseNo:'EXPO-ONLY',cashierShiftId:'karavali-closed',businessUnit:'exhibition',exhibitionId:'karavali-event',paymentSource:'exhibition_counter'};
const contradictoryExpense={...expoExpense,id:'contradictory-expense',expenseNo:'CONTRADICTORY',cashierShiftId:'closed'};
const unknownExpense={...expense,id:'unknown-expense',expenseNo:'UNKNOWN-SCOPE',cashierShiftId:undefined};
const unlinkedStoreExpense={...expense,id:'unlinked-store',expenseNo:'STORE-UNLINKED',cashierShiftId:'missing-store-shift',businessUnit:'store',paymentSource:'store_counter',exhibitionId:''};
export const collection=(_db,name,..._parts)=>name,doc=(_db,...parts)=>parts.join('/');
export const serverTimestamp=()=>null,runTransaction=async()=>{(window.__writes??=[]).push('transaction');throw Error('Fixture forbids mutations')};
const snap=(v)=>({id:v?.id??'missing',data:()=>v??{},exists:()=>!!v,metadata:{fromCache:false}});
export async function getDoc(ref){(window.__reads??=[]).push({kind:'doc',ref,uid:auth.currentUser?.uid});const uid=ref.split('/')[1];return snap({id:uid,role:uid==='fixture'?role:window.__nextRole,status:scenario==='inactive'?'inactive':'active'});}
export async function getDocs(ref){const uid=auth.currentUser?.uid,variant=window.__loadVariant;(window.__reads??=[]).push({kind:'collection',ref,uid});if((scenario==='slow-books'&&uid==='fixture')||(scenario==='same-uid'&&!variant)){await new Promise(r=>(window.__pendingBooks??=[]).push(r));window.__returnedBooks=(window.__returnedBooks??0)+1;}if(window.__failBooks)throw Error('Synthetic Books read failure');if(ref==='cashierShifts'&&window.__failShift)throw Error('Synthetic shift history unavailable');if(ref==='cashierShifts'&&window.__delayShift){await new Promise(r=>window.__releaseShift=r);window.__shiftReturned=true;}let records=[];if(ref==='cashierShifts'){if(uid!=='fixture'||scenario==='closed'||variant==='closed')records=[{id:'active-control',status:'closed',activeShiftId:null},expoOpen,expoClosed];else if(scenario==='unknown')records=[{id:'active-control',status:'open',activeShiftId:'missing'},current];else if(scenario==='wrong-control')records=[{id:'active-control',status:'open',activeShiftId:'karavali-open'},expoOpen,expoClosed,previous];else if(scenario==='wrong-prior')records=[{id:'active-control',status:'closed',activeShiftId:null,lastClosedShiftId:'karavali-closed'},expoClosed,previous];else records=[{id:'active-control',status:'open',activeShiftId:'current'},current,previous,automatic,invalidAutomatic,legacy,{...legacy,id:'undated',closedAtClient:'invalid'},expoOpen,expoClosed,expoPending,malformedScope];}if(ref==='expenses'&&uid==='fixture')records=[expense,expoExpense,contradictoryExpense,unknownExpense,unlinkedStoreExpense];return {docs:records.map(snap),metadata:{fromCache:ref==='cashierShifts'&&Boolean(window.__cachedShift),hasPendingWrites:false}};}
export const httpsCallable=(_f,name)=>async(payload)=>{const uid=auth.currentUser?.uid;(window.__calls??=[]).push({name,payload,uid});if(name!=='getCashierClosingSummary'){(window.__writes??=[]).push(name);throw Error('Unexpected mutation callable');}if(scenario==='slow-summary'||window.__delaySummary){await new Promise(r=>{window.__releaseSummary=r});window.__summaryReturned=true;}if(scenario==='summary-error'||window.__failSummary)throw Error('Synthetic summary failure');return {data:summary};};
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'daily-closing-books-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0fixture';},load(id){if(id==='\0fixture')return fixture;},transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import{mount}from'svelte';import Books from './modules/books/Books.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(Books,{target:document.getElementById('fixture')});`;
 if(id.endsWith('/services/firebase/client.ts'))return `export{auth,db,functions,app,hasConfig}from'firebase/firestore';`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox','--disable-dev-shm-usage']});
async function open(width,role,scenario='normal'){
 const p=await browser.newPage({viewport:{width,height:844},timezoneId:'America/Los_Angeles'});p.setDefaultTimeout(45000);p.on('pageerror',e=>console.error('Browser error',e.message));p.on('console',m=>{if(m.type()==='error')console.error('Browser console',m.text());});await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.goto('http://127.0.0.1:'+port+'/?role='+role+'&scenario='+scenario,{waitUntil:'domcontentloaded',timeout:60000});return p;
}
const tab=p=>p.getByRole('button',{name:'Daily Cash Report',exact:true}),view=p=>p.getByRole('region',{name:'Daily closing dashboard'}),current=p=>p.getByRole('article',{name:'Current Store drawer'});
const noWrites=async p=>assert.deepEqual(await p.evaluate(()=>window.__writes??[]),[]);
try{
 for(const role of ['owner','super_admin','accounts','manager','cashier','telecaller','inventory_manager','hr','marketing','dispatch'])for(const width of [320,390,768,1280]){
  const p=await open(width,role);
  if(!['owner','super_admin','accounts'].includes(role)){
   await p.getByText('Books access unavailable. Check your assigned role and Firestore rules.',{exact:true}).waitFor();assert.equal(await tab(p).count(),0);assert.equal(await view(p).count(),0);
   assert.deepEqual(await p.evaluate(()=>window.__calls??[]),[]);assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.kind==='collection').length),0);await noWrites(p);await p.close();console.log(role,width+'px denied PASS');continue;
  }
  try{await tab(p).waitFor();}catch(e){console.error('Books initial view',await p.locator('body').innerText());throw e;}assert.deepEqual(await p.evaluate(()=>window.__calls??[]),[]);assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.kind==='collection').length),10);assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.ref==='cashierShifts').length),0);await tab(p).click();
  await current(p).getByText('₹115.00',{exact:true}).waitFor();
  assert.match(await current(p).innerText(),/Not submitted/);assert.match(await current(p).innerText(),/2 other cash movements/);assert.match(await current(p).innerText(),/1 unclear payment records/);
  assert.equal(await p.getByRole('heading',{name:'Daily Cashier & Drawer Report',exact:true}).count(),1);assert.equal(await p.getByRole('button',{name:'Print / Save PDF',exact:true}).count(),1);
  await p.getByLabel('Closing date',{exact:true}).fill('2026-12-27');const closed=p.getByRole('article',{name:'Closing check for Synthetic previously closed cashier'});await closed.waitFor();
  assert.match(await closed.innerText(),/Original submitted cash\s*₹115\.00/);assert.match(await closed.innerText(),/Current recorded cash count: ₹110\.00/);assert.match(await closed.innerText(),/Card recorded \/ checked\s*₹15\.00 \/ ₹0\.00/);assert.match(await p.getByRole('article',{name:'Closing check for Synthetic legacy cashier'}).innerText(),/Electronic checks, paid petty and expected cash unavailable/);
  const auto=p.getByRole('article',{name:'Closing check for Synthetic automatic cashier'});await auto.waitFor();assert.match(await auto.innerText(),/Automatically balanced/);assert.match(await auto.innerText(),/not human Finance review or bank settlement/);assert.equal(await auto.getByText('Reviewed',{exact:true}).count(),0);
  assert.equal(await p.getByRole('article',{name:'Closing check for Synthetic Karavali closed cashier'}).count(),0);
  assert.equal(await p.getByRole('article',{name:'Closing check for Synthetic Chikmagalur pending cashier'}).count(),0);assert.equal(await p.getByText('₹3,890.00',{exact:true}).count(),0);
  assert.match(await p.locator('.closing-status').innerText(),/Store drawer records · 1 automatically balanced/);
  assert.ok(await p.getByText(/Scope exceptions: 1 drawer record\(s\) and 2 expense record\(s\)/).isVisible());
  const invalidAuto=p.getByRole('article',{name:'Closing check for Synthetic incomplete automatic cashier'});await invalidAuto.waitFor();assert.match(await invalidAuto.innerText(),/Auto-close evidence unavailable/);
  await p.getByLabel('Business date',{exact:true}).fill('2026-12-27');assert.match(await p.locator('.daily-report-status').innerText(),/1 automatically balanced/);
  await view(p).evaluate(e=>e.scrollIntoView({block:'start'}));
  const geo=await p.evaluate(()=>({scroll:document.documentElement.scrollWidth,width:innerWidth,header:document.querySelector('.closing-head').getBoundingClientRect().height,expected:document.querySelector('.daily-closing .highlight').getBoundingClientRect().bottom}));
  assert.ok(geo.scroll<=width+2&&geo.header<=80&&geo.expected>0&&geo.expected<844,JSON.stringify(geo));
  assert.deepEqual(await p.evaluate(()=>window.__calls),[{name:'getCashierClosingSummary',payload:{shiftId:'current'},uid:'fixture'}]);
  assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.kind==='collection').length),11);
  await p.emulateMedia({media:'print'});assert.equal(await view(p).isVisible(),false);assert.ok(await p.locator('.daily-cash-report').isVisible());await p.emulateMedia({media:'screen'});
  await current(p).getByRole('button',{name:/Check current drawer/}).click();await current(p).getByText('₹115.00',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.length),2);
  await p.getByRole('button',{name:'Refresh records',exact:false}).click();await current(p).getByText('₹115.00',{exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.__calls.length),3);assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.kind==='collection').length),22);
  await noWrites(p);await p.close();console.log(role,width+'px',JSON.stringify(geo));
 }
 for(const scenario of ['closed','unknown','wrong-control','wrong-prior','summary-error','inactive','slow-books','slow-summary','stale-refresh','same-uid']){
  const p=await open(390,'owner',scenario);
  if(scenario==='inactive'){await p.getByText('Books access unavailable. Check your assigned role and Firestore rules.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.kind==='collection').length),0);}
  else if(scenario==='slow-books'){
   await p.waitForFunction(()=>window.__pendingBooks?.length===10);await p.evaluate(()=>window.__switch('other','cashier'));await p.getByText('Books access unavailable. Check your assigned role and Firestore rules.',{exact:true}).waitFor();await p.evaluate(()=>window.__pendingBooks.forEach(r=>r()));await p.waitForFunction(()=>window.__returnedBooks===10);await p.evaluate(()=>new Promise(requestAnimationFrame));assert.equal(await tab(p).count(),0);assert.equal(await view(p).count(),0);assert.deepEqual(await p.evaluate(()=>window.__calls??[]),[]);
  }else if(scenario==='same-uid'){
   await p.waitForFunction(()=>window.__pendingBooks?.length===10);await p.evaluate(()=>{window.__loadVariant='closed';window.__switch('fixture','owner')});await tab(p).click();await current(p).getByText('No open drawer',{exact:false}).waitFor();await p.evaluate(()=>window.__pendingBooks.forEach(r=>r()));await p.waitForFunction(()=>window.__returnedBooks===10);await p.evaluate(()=>new Promise(requestAnimationFrame));assert.doesNotMatch(await view(p).innerText(),/Synthetic active cashier|Synthetic previously closed cashier|₹115\.00/);assert.deepEqual(await p.evaluate(()=>window.__calls??[]),[]);
  }else{
   await tab(p).click();
   if(['closed','unknown','wrong-control','wrong-prior'].includes(scenario)){await current(p).getByText(scenario==='closed'?'No open drawer':'Current drawer state could not be verified',{exact:false}).waitFor();assert.deepEqual(await p.evaluate(()=>window.__calls??[]),[]);}
   if(scenario==='summary-error'){await current(p).getByText('Current summary unavailable',{exact:false}).waitFor();assert.doesNotMatch(await current(p).innerText(),/₹115\.00/);}
   if(scenario==='slow-summary'){await current(p).getByText('Loading current drawer summary',{exact:false}).waitFor();await p.waitForFunction(()=>typeof window.__releaseSummary==='function');await p.evaluate(()=>window.__switch('other','accounts'));await current(p).getByText('No open drawer',{exact:false}).waitFor();await p.evaluate(()=>window.__releaseSummary());await p.waitForFunction(()=>window.__summaryReturned===true);await p.evaluate(()=>new Promise(requestAnimationFrame));assert.doesNotMatch(await view(p).innerText(),/Synthetic active cashier|Synthetic previously closed cashier|₹115\.00/);assert.deepEqual(await p.evaluate(()=>window.__calls),[{name:'getCashierClosingSummary',payload:{shiftId:'current'},uid:'fixture'}]);}
   if(scenario==='stale-refresh'){await current(p).getByText('₹115.00',{exact:true}).waitFor();await p.evaluate(()=>{window.__delaySummary=true;window.__failBooks=true});await current(p).getByRole('button',{name:/Check current drawer/}).click();await current(p).getByText('Loading current drawer summary',{exact:false}).waitFor();await p.waitForFunction(()=>typeof window.__releaseSummary==='function');await p.getByRole('button',{name:'Refresh records',exact:false}).click();await p.getByText('Books access unavailable. Check your assigned role and Firestore rules.',{exact:true}).waitFor();await p.evaluate(()=>window.__releaseSummary());await p.waitForFunction(()=>window.__summaryReturned===true);await p.evaluate(()=>new Promise(requestAnimationFrame));assert.equal(await view(p).count(),0);}
  }
  if(['closed','wrong-control','wrong-prior'].includes(scenario)){
   assert.equal(await p.getByRole('article',{name:'Closing check for Synthetic Karavali closed cashier'}).count(),0);
   await p.getByRole('button',{name:'Cash Control',exact:true}).click();await p.getByRole('heading',{name:'Company Cash Ledger Comparison'}).waitFor();assert.equal(await p.getByText('Synthetic Karavali closed cashier',{exact:false}).count(),0);assert.equal(await p.getByRole('button',{name:'Manager action',exact:true}).count(),0);
  }
  await noWrites(p);await p.close();console.log('Integrated scenario',scenario,'PASS');
 }
 const p=await open(390,'owner');await tab(p).waitFor();
 await p.evaluate(()=>window.__failShift=true);await tab(p).click();
 await p.getByText('Synthetic shift history unavailable',{exact:true}).waitFor();assert.equal(await p.getByRole('heading',{name:'Daily Cashier & Drawer Report',exact:true}).count(),0);assert.equal(await view(p).count(),0);
 await p.evaluate(()=>{window.__failShift=false;window.__cachedShift=true;});await p.getByRole('button',{name:'Retry cashier shift records'}).click();await p.getByText(/Current cashier shift records could not be confirmed/).waitFor();assert.equal(await view(p).count(),0);await p.evaluate(()=>window.__cachedShift=false);await p.getByRole('button',{name:'Retry cashier shift records'}).click();await current(p).getByText('₹115.00',{exact:true}).waitFor();
 assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.ref==='cashierShifts').length),3);
 await p.getByRole('button',{name:'Shift Audit',exact:true}).click();await p.getByRole('heading',{name:'Store Cashier Shift Audit'}).waitFor();assert.equal(await p.getByText('EXPO-ONLY',{exact:true}).count(),0);assert.equal(await p.getByText('CONTRADICTORY',{exact:true}).count(),0);assert.equal(await p.getByText('UNKNOWN-SCOPE',{exact:true}).count(),0);assert.ok(await p.getByText('STORE-UNLINKED',{exact:true}).isVisible());assert.ok(await p.getByText(/Some petty-cash expense records do not link/).isVisible());
 await p.getByRole('button',{name:'Overview',exact:true}).click();await p.getByRole('button',{name:'Cash Control',exact:true}).click();await p.getByRole('heading',{name:'Manager drawer controls'}).waitFor();assert.equal(await p.evaluate(()=>window.__reads.filter(r=>r.ref==='cashierShifts').length),3);await noWrites(p);await p.close();
 const q=await open(390,'owner');await tab(q).waitFor();await q.evaluate(()=>window.__delayShift=true);await tab(q).click();await q.waitForFunction(()=>typeof window.__releaseShift==='function');await q.evaluate(()=>window.__switch('other','cashier'));await q.getByText('Books access unavailable. Check your assigned role and Firestore rules.',{exact:true}).waitFor();await q.evaluate(()=>window.__releaseShift());await q.waitForFunction(()=>window.__shiftReturned===true);assert.equal(await view(q).count(),0);assert.deepEqual(await q.evaluate(()=>window.__calls??[]),[]);await noWrites(q);await q.close();
 console.log('Books: 10 core requests, zero shift docs on Overview; one deferred mixed-scope shift read only when needed, retry, stale-role denial, same-session section reuse and original refresh counts PASS');
}finally{await browser.close();await vite.close();}
