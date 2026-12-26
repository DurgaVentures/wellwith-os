import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';

const shell=readFileSync(new URL('../src/app/AppShell.svelte',import.meta.url),'utf8');
assert.ok(shell.includes("{ key: 'staffAttendance', label: 'Staff Portal', group: 'Workspace' }"),'Staff Portal remains in Workspace');
assert.ok(shell.includes("item.key === 'dashboard' || item.key === 'staffAttendance' || item.key === 'pos'"),'Staff Portal remains in mobile quick navigation');
assert.ok(shell.includes("<StaffPunchReminder hidden={active==='staffAttendance'} onOpen={()=>selectModule('staffAttendance')}/>"),'Morning reminder opens Staff Portal');
assert.ok(shell.includes("{:else if active === 'staffAttendance'}\n        <ActiveComponent onNavigate={selectModule} />"),'Staff Portal receives navigation callback');
assert.ok(shell.includes("<ActiveComponent role={currentRole} initialModule={active}/>"),'Exhibition workspace receives role and route');
assert.ok(shell.includes('active === item.key || (isExhibitionModule(active)&&isExhibitionModule(item.key))'),'Exhibition aliases preserve selected menu highlighting');
const fakeDate='2026-12-28';
const fixtureImports=`const fixture=()=>window.__attendanceFixture as any;const doc=(db:any,...x:string[])=>x.join('/');const getDocFromServer=async(path:string)=>{const f=fixture();const value=path==='users/staff'?{role:f.role,status:f.active?'active':'inactive'}:path==='staffAttendanceProfiles/staff'?f.profile:path.startsWith('staffShiftSessions/')?f.shift:path.startsWith('staffLunchSessions/')?f.lunch:path==='attendanceSettings/exhibition'?f.site:null;return{exists:()=>value!=null,data:()=>value};};`;
const fixtureCalls=`const httpsCallable=(f:any,name:string)=>async (payload:any)=>{const x=window.__attendanceFixture as any;x.calls.push({name,payload});if(name==='recordStaffAttendance'){if(payload.action==='get_today_status')return{data:{date:'${fakeDate}',status:x.shift?.status??'not_started',shouldRemind:x.reminderDue&&!x.shift,siteNames:['Store','Synthetic Exhibition']}};if(payload.action==='check_in'){x.shift={...x.shift,status:'checked_in',checkInAt:{toDate:()=>new Date('2026-12-28T03:30:00Z')},checkInSite:{siteId:'store',siteName:'Store'}};return{data:{siteName:'Store'}};}if(payload.action==='check_out'){x.shift={...x.shift,status:'completed',checkOutAt:{toDate:()=>new Date('2026-12-28T12:30:00Z')},checkOutSite:{siteId:'exhibition',siteName:'Synthetic Exhibition'}};return{data:{siteName:'Synthetic Exhibition'}};}throw Error('Unexpected attendance action');}if(name==='manageHrRecords'&&payload.action==='saveExhibitionAttendanceSite'){x.site={...payload,updatedAt:{seconds:123,nanoseconds:456}};if(x.failOnce){x.failOnce=false;throw Error('Fixture response lost');}return{data:{requestId:payload.requestId,replayed:false}};}if(name==='manageStaffCounterExpenses'){if(payload.action==='list'){if(payload.scope!=='own')throw Error('Staff Portal must request own-only scope');return{data:{own:x.counterRequests,pending:[],canPay:false,mayReview:false,payoutsEnabled:false,activeShiftId:null,more:false}};}if(payload.action==='request'){x.counterRequests.push({id:'request-'+x.counterRequests.length,requesterUid:'staff',requesterName:'Synthetic Staff',amountPaise:Math.round(payload.amount*100),category:payload.category,description:payload.description,proofReference:payload.proofReference,status:'pending',expenseNo:'',resolutionNote:'',createdAt:Date.now()});return{data:{saved:true,status:'pending',id:x.counterRequests.at(-1).id}};}if(payload.action==='cancel'){const row=x.counterRequests.find((y:any)=>y.id===payload.id);if(!row)throw Error('Unknown request');row.status='cancelled';return{data:{saved:true,status:'cancelled'}};}throw Error('Staff Portal exposed a privileged request action');}throw Error('Unexpected callable '+name);};`;
const vite=await createServer({configFile:false,cacheDir:'/tmp/wellwith-staff-portal-vite',server:{host:'127.0.0.1',port:5195,strictPort:true},plugins:[{name:'attendance-test-fixture',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import StaffAttendance from './modules/hr/StaffAttendance.svelte';import StaffPunchReminder from './modules/hr/StaffPunchReminder.svelte';import ExhibitionAttendanceSite from './modules/hr/ExhibitionAttendanceSite.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';const target=document.getElementById('fixture');const navigate=(key)=>{window.__attendanceFixture.navigation.push(key);};if(location.search.includes('reminder'))mount(StaffPunchReminder,{target,props:{onOpen:()=>navigate('staffAttendance')}});else if(location.search.includes('configuration'))mount(ExhibitionAttendanceSite,{target});else mount(StaffAttendance,{target,props:{onNavigate:navigate}});`;
 if(id.endsWith('/StaffAttendance.svelte')||id.endsWith('/ExhibitionAttendanceSite.svelte'))return source.replace(/import \{[^}]*getDocFromServer[^}]*\} from 'firebase\/firestore';/,fixtureImports).replace("import { httpsCallable } from 'firebase/functions';",fixtureCalls);
 if(id.endsWith('/StaffPunchReminder.svelte')||id.endsWith('/StaffCounterExpenses.svelte'))return source.replace(/import\s*\{\s*httpsCallable\s*\}\s*from\s*'firebase\/functions';/,fixtureCalls);
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'staff'}},db={},functions={};`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth:any,cb:any){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,args:['--no-sandbox']});
async function makePage(width,options={}){
 const context=await browser.newContext({viewport:{width,height:844},geolocation:{latitude:12.97,longitude:77.59,accuracy:15},permissions:['geolocation']});const p=await context.newPage();p.setDefaultTimeout(15000);
 await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
 await p.clock.setFixedTime(new Date('2026-12-28T03:30:00Z'));
 await p.addInitScript(flags=>{window.__attendanceFixture={role:'cashier',active:true,profile:{employeeId:'emp_staff',employeeName:'Synthetic Staff',status:'active',lunchAllowanceMinutes:45,gpsRequired:true},shift:null,lunch:null,site:null,calls:[],navigation:[],counterRequests:[],reminderDue:true,...flags};},options);return {p,context};
}
async function noOverflow(p){assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));}
try{
 for(const width of [320,390,768,1280]){
  const {p,context}=await makePage(width);await p.goto('http://127.0.0.1:5195/');await p.getByRole('button',{name:'Punch in',exact:false}).waitFor();await noOverflow(p);
  await p.getByRole('region',{name:'Staff self-service'}).waitFor();for(const label of ['Payslips','Staff wallet','Leave','Punch correction','Holidays','Announcements'])assert.ok(await p.getByRole('button',{name:new RegExp(label,'i')}).first().isVisible(),label);
  assert.equal(await p.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.payload.action==='check_in'||x.payload.action==='check_out').length),0);
  await p.getByRole('button',{name:/Payslips/}).click();assert.deepEqual(await p.evaluate(()=>window.__attendanceFixture.navigation),['payslips']);
  const counter=p.getByRole('region',{name:'Staff counter expenses'});await counter.waitFor();
  await counter.getByRole('button',{name:/Small expenses \/ counter cash/}).click();
  await counter.getByText(/New counter payouts are awaiting the protected security release/).waitFor();
  assert.equal(await counter.getByText('Awaiting counter payment',{exact:true}).count(),0);
  assert.equal(await counter.getByRole('button',{name:'Confirm paid',exact:true}).count(),0);
  assert.equal(await counter.getByRole('button',{name:'Decline',exact:true}).count(),0);
  await counter.getByRole('button',{name:/Request cash expense/}).click();
  await counter.getByLabel('Amount (₹)').fill('12.50');
  await counter.getByLabel('Purpose',{exact:true}).fill('Synthetic Staff Portal courier');
  await counter.getByRole('button',{name:'Submit request',exact:true}).click();
  await counter.getByText('Request submitted. No cash has been deducted yet.').waitFor();
  await counter.getByText('Synthetic Staff Portal courier',{exact:true}).waitFor();
  await counter.getByText(/Awaiting payment/).last().waitFor();
  const counterCalls=await p.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.name==='manageStaffCounterExpenses'));
  assert.ok(counterCalls.filter(x=>x.payload.action==='list').every(x=>x.payload.scope==='own'));
  assert.equal(counterCalls.filter(x=>x.payload.action==='request').length,1);
  assert.equal(counterCalls.find(x=>x.payload.action==='request').payload.amount,12.5);
  assert.equal(counterCalls.filter(x=>['pay','decline'].includes(x.payload.action)).length,0);
  await noOverflow(p);
  await counter.getByRole('button',{name:'Cancel',exact:true}).click();
  await counter.getByText('Expense request cancelled.',{exact:true}).waitFor();
  // Actual user-initiated punches pass real browser geolocation to the isolated callable fixture.
  if(width===390){
   await p.getByRole('button',{name:'Punch in',exact:false}).click();await p.getByText('Punch in recorded at Store.',{exact:true}).waitFor();await p.getByRole('button',{name:'Punch out',exact:false}).waitFor();
   await context.setGeolocation({latitude:12.9816,longitude:77.6046,accuracy:18});await p.getByRole('button',{name:'Punch out',exact:false}).click();await p.getByText('Punch out recorded at Synthetic Exhibition.',{exact:true}).waitFor();
   assert.ok(await p.locator('.punch-cell').nth(0).getByText('Store',{exact:true}).isVisible());assert.ok(await p.locator('.punch-cell').nth(1).getByText('Synthetic Exhibition',{exact:true}).isVisible());
   const punches=await p.evaluate(()=>window.__attendanceFixture.calls.filter(x=>['check_in','check_out'].includes(x.payload.action)));assert.deepEqual(punches.map(x=>x.payload.action),['check_in','check_out']);assert.deepEqual(punches[0].payload.location,{latitude:12.97,longitude:77.59,accuracy:15});assert.deepEqual(punches[1].payload.location,{latitude:12.9816,longitude:77.6046,accuracy:18});assert.ok(punches.every(x=>x.payload.date===fakeDate));await noOverflow(p);
  }
  await context.close();console.log(`${width}px: Staff Portal visible, role-allowed service links, own-only counter requests, payout warning, no overflow${width===390?', Store-to-Exhibition GPS punches, recorded site labels and exact callable dates':''}`);
 }
 const {p:rem,context:remContext}=await makePage(390);await rem.goto('http://127.0.0.1:5195/?reminder');await rem.getByRole('status',{name:'Morning attendance reminder'}).waitFor();await noOverflow(rem);await rem.getByRole('button',{name:'Punch in',exact:true}).click();assert.deepEqual(await rem.evaluate(()=>window.__attendanceFixture.navigation),['staffAttendance']);assert.equal(await rem.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.payload.action==='check_in').length),0);await rem.reload();await rem.waitForFunction(()=>window.__attendanceFixture!==undefined);assert.equal(await rem.getByText('Good morning! Not punched in yet?',{exact:true}).count(),0);await remContext.close();
 const {p:off,context:offContext}=await makePage(390,{reminderDue:false});await off.goto('http://127.0.0.1:5195/?reminder');await off.waitForFunction(()=>window.__attendanceFixture?.calls.some(x=>x.payload.action==='get_today_status'));assert.equal(await off.getByText('Good morning! Not punched in yet?',{exact:true}).count(),0);await offContext.close();
 const {p:blocked,context:blockedContext}=await makePage(390,{role:'unknown'});await blocked.goto('http://127.0.0.1:5195/');await blocked.getByRole('alert').waitFor();assert.equal(await blocked.getByRole('region',{name:'Staff self-service'}).count(),0);assert.equal(await blocked.getByRole('button',{name:'Punch in',exact:true}).count(),0);assert.equal(await blocked.getByRole('region',{name:'Staff counter expenses'}).count(),0);assert.equal(await blocked.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.name==='manageStaffCounterExpenses').length),0);await blockedContext.close();
 const {p:recovery,context:recoveryContext}=await makePage(390,{role:'owner'});
 await recovery.addInitScript(()=>sessionStorage.setItem('wellwith-staff-counter-expense-v1:staff',JSON.stringify({uid:'staff',action:{action:'pay',id:'old',shiftId:'old-shift',amountPaise:100}})));
 await recovery.goto('http://127.0.0.1:5195/');
 const recoverCard=recovery.getByRole('region',{name:'Staff counter expenses'});
 await recoverCard.getByText(/existing cashier \/ finance action is awaiting confirmation/).waitFor();
 assert.equal(await recoverCard.getByRole('button',{name:'Retry saved action'}).count(),0);
 assert.equal(await recoverCard.getByRole('button',{name:/Request cash expense/}).isEnabled(),false);
 assert.equal(await recovery.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.payload.action==='pay').length),0);
 assert.ok(await recovery.evaluate(()=>sessionStorage.getItem('wellwith-staff-counter-expense-v1:staff')!==null));
 await recoveryContext.close();
 const {p:cfg,context:cfgContext}=await makePage(320,{role:'owner'});await cfg.goto('http://127.0.0.1:5195/?configuration');await cfg.getByRole('checkbox',{name:/Enable Exhibition/}).waitFor();await cfg.getByRole('checkbox',{name:/Enable Exhibition/}).check();await cfg.getByRole('button',{name:/Use my current GPS/}).click();await cfg.getByText(/Location fetched/).waitFor();await cfg.getByLabel('Site name').fill('Synthetic Exhibition');await cfg.evaluate(()=>window.__attendanceFixture.failOnce=true);await cfg.getByRole('button',{name:'Save Exhibition GPS',exact:true}).click();await cfg.getByText(/Save result is uncertain/).waitFor();await cfg.getByRole('button',{name:'Retry same change'}).click();await cfg.getByText(/Exhibition attendance area saved/).waitFor();const cfgCalls=await cfg.evaluate(()=>window.__attendanceFixture.calls.filter(x=>x.name==='manageHrRecords'));assert.equal(cfgCalls.length,2);assert.deepEqual(cfgCalls[0],cfgCalls[1]);assert.equal(cfgCalls[0].payload.enabled,true);assert.equal(cfgCalls[0].payload.activeFrom,fakeDate);assert.equal(cfgCalls[0].payload.latitude,12.97);assert.equal(cfgCalls[0].payload.longitude,77.59);await noOverflow(cfg);await cfgContext.close();
 console.log('Reminder opt-out, server no-reminder state, unknown role denial, HR Exhibition GPS form and idempotent exact retry verified. No production network or data.');
}finally{await browser.close();await vite.close();}
