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
const snap=(id,data)=>({id,exists:()=>data!==null,data:()=>data,metadata:{fromCache:false,hasPendingWrites:false}});
const row=snap('fixture',{role,status:'active',name:'Fixture Owner'});
const shift=snap('shift',{id:'shift',status:'open',cashierUid:role==='cashier'?'fixture':'synthetic-other',cashierName:'Synthetic cashier',openingCash:1000,openedAtClient:'2027-01-02T08:00:00Z'});
export const doc=(_db,...p)=>p.join('/'),collection=doc,getDoc=async path=>path==='cashierShifts/active-control'?snap('active-control',{status:'open',activeShiftId:'shift'}):path==='cashierShifts/shift'?shift:row,getDocs=async()=>({docs:[],size:0,metadata:{fromCache:false,hasPendingWrites:false}}),getDocFromServer=getDoc;
export const onSnapshot=(_r,optionsOrCb,maybeCb)=>{const cb=typeof optionsOrCb==='function'?optionsOrCb:maybeCb;queueMicrotask(()=>cb(row));return()=>{}};
export const query=(...x)=>x,where=query,limit=query,orderBy=query;
export const serverTimestamp=()=>{throw Error('Unexpected write')},writeBatch=serverTimestamp,runTransaction=serverTimestamp;
`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/auth','firebase/firestore','firebase/functions','firebase/messaging']},server:{host:'127.0.0.1',port:5229,strictPort:true},plugins:[{
 name:'workspace-navigation-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/firestore')return '\0nav-data';if(id==='firebase/functions')return '\0nav-functions';if(id==='firebase/auth')return '\0nav-auth';if(id==='firebase/messaging')return '\0nav-message';},
 load(id){
 if(id==='\0nav-data')return data;
 if(id==='\0nav-functions')return 'export const httpsCallable=(_f,name)=>async p=>{if(name==="getCashierClosingSummary"&&p.shiftId==="shift")return {data:{version:1,shiftId:"shift",date:"2027-01-02",shiftStartedAt:1,asOf:2,openingCashPaise:100000,expectedCashPaise:376000,shift:{cash:276000,upi:0,card:0,bank:0},today:{cash:276000,upi:0,card:0,bank:0},pettyCashPaise:0,pettyCount:0,todayPettyCashPaise:0,otherCashMovements:0,unresolvedPayments:0,businessDayChanged:false,reviewDigest:"a".repeat(64)}};if(name==="manageStaffCounterExpenses"&&p.action==="list")return {data:{own:[],pending:[],canPay:false,mayReview:false,payoutsEnabled:false,activeShiftId:null,more:false}};throw Error("Unexpected callable "+name)};';
 if(id==='\0nav-auth')return 'export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{}},signInWithEmailAndPassword=()=>{},signOut=()=>{};';
 if(id==='\0nav-message')return 'export const isSupported=async()=>false,getMessaging=()=>{},onMessage=()=>{};';
 },
 transform(source,id){
 if(id.endsWith('/src/main.ts'))return "import {mount} from 'svelte';import Shell from './app/AppShell.svelte';import {workspaceGroupsFor,dailyActionsFor,mobileActionsFor,customerTabsFor} from './app/workspaceNavigation';import {getAllowedModules} from './permissions/rbac';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';const role=new URLSearchParams(location.search).get('role');window.__policy={groups:workspaceGroupsFor(role),daily:dailyActionsFor(role),mobile:mobileActionsFor(role),tabs:customerTabsFor(role),allowed:getAllowedModules(role)};mount(Shell,{target:document.getElementById('app')});";
 if(id.endsWith('/services/firebase/client.ts'))return "export const auth={currentUser:{uid:'fixture'}},db={},functions={},app=null,hasConfig=true;";
 if(id.endsWith('/customerStore/staffOrderPush.ts'))return 'export const clearStaffOrderPushBinding=async()=>{},disableStaffOrderPush=async()=>{},reconcileStaffOrderPush=async()=>{},staffOrderPushMatches=async()=>false;';
 if(['/hr/StaffPunchReminder.svelte','/hr/CounterHandoverExceptions.svelte'].some(x=>id.endsWith(x)))return '<script>let props=$props();</script>';
 const relative=id.split('/src/')[1]?.split('?')[0];if(relative&&paths.has(relative)&&!relative.endsWith('/Dashboard.svelte'))return `<script>let props=$props();</script><h1 data-testid="fixture-module" data-dues-mode={props.initialDuesOnly===true?"dues":"all"}>{props.initialModule||${JSON.stringify(paths.get(relative))}}</h1>`;
 }} ,svelte()]});
await vite.listen();
let browser;
try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
 const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
 async function verifyCompact(p,width,policy,zoom=false){
  const data=await p.evaluate(({zoom})=>{
   const el=document.querySelector('.command-centre'),q=document.querySelector('.action-strip'),w=document.querySelector('.workspace-grid');
   const rect=e=>e.getBoundingClientRect();
   const labels=[...document.querySelectorAll('.workspace-name,.action-word')].filter(e=>e.getClientRects().length);
   const broken=[],clipped=[];
   for(const label of labels){const node=label.firstChild;if(node?.nodeType!==Node.TEXT_NODE)throw Error('Expected separate label text node');for(const word of node.textContent.matchAll(/\S+/g)){let range=document.createRange();range.setStart(node,word.index);range.setEnd(node,word.index+word[0].length);const boxes=[...range.getClientRects()];if(boxes.length!==1)broken.push(word[0]);const card=label.closest('summary,button'),bounds=rect(card);if(boxes.some(r=>r.left<bounds.left-1||r.right>bounds.right+1))clipped.push(word[0]);}}
   const actions=[...q.querySelectorAll('button')],summaries=[...w.querySelectorAll('summary')];
   const sizes=actions.map(e=>({height:rect(e).height,side:rect(e.querySelector('span')).right<=rect(e.querySelector('b')).left+1}));
   return {scroll:document.documentElement.scrollWidth,width:innerWidth,quickColumns:getComputedStyle(q).gridTemplateColumns.split(' ').length,workspaceColumns:getComputedStyle(w).gridTemplateColumns.split(' ').length,broken,clipped,sizes,workspaceHeights:summaries.map(x=>rect(x).height),workspaceTop:rect(w).top,quickTop:rect(q).top,quickBottom:rect(q).bottom,pageTop:rect(el).top,metricsTop:document.querySelector('.overview-section')?rect(document.querySelector('.overview-section')).top:0,cash:document.querySelector('.shift-heading')?rect(document.querySelector('.shift-heading')).height:0};
  },{zoom});
  assert.equal(data.broken.length,0,'split words '+JSON.stringify(data));assert.equal(data.clipped.length,0,'clipped words '+JSON.stringify(data));assert.ok(data.scroll<=data.width+2,'overflow '+JSON.stringify(data));assert.ok(data.sizes.every(x=>x.side&&x.height>=44),'side-by-side actions '+JSON.stringify(data));assert.ok(data.workspaceHeights.every(x=>x>=44),'touch targets '+JSON.stringify(data));
  if(width<=650&&!zoom){assert.equal(data.quickColumns,2);assert.equal(data.workspaceColumns,1);assert.ok(data.sizes.every(x=>x.height<=78),'oversize shortcut '+JSON.stringify(data));assert.ok(data.quickTop-data.pageTop<=620,'daily actions below compact fold '+JSON.stringify(data));assert.ok(data.quickBottom-data.pageTop<820,'daily actions too tall '+JSON.stringify(data));assert.ok(!data.metricsTop||data.metricsTop<data.quickTop,'KPIs precede daily actions '+JSON.stringify(data));if(data.cash)assert.ok(data.cash<=76,'cash counter too tall '+JSON.stringify(data));}
  if(zoom){assert.equal(data.quickColumns,1);assert.equal(data.workspaceColumns,1);}
  assert.deepEqual(await p.locator('.workspace-name').allTextContents(),policy.groups.map(x=>x.label));
  return data;
 }
 for(const width of [320,375,390,430,768,1280])for(const role of roles){
  const p=await browser.newPage({viewport:{width,height:844},isMobile:width<=650,hasTouch:width<=650,deviceScaleFactor:width===375||width===390?3:width<=650?2:1});p.setDefaultTimeout(20000);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5229/?role='+role);
  const quick=p.getByRole('region',{name:'Quick actions'});await quick.waitFor();
  const policy=await p.evaluate(()=>window.__policy);
  assert.equal(await quick.getByRole('button').count(),policy.daily.length);
  assert.deepEqual(await quick.getByRole('button').locator('b').allTextContents(),policy.daily.map(x=>x.label));
  assert.deepEqual(await p.locator('.sidebar .workspace-group-toggle .nav-label').allTextContents(),policy.groups.map(x=>x.label));
  assert.equal(await p.locator('.workspace-grid details').count(),policy.groups.length);
  const ownerCash=['super_admin','owner','manager'].includes(role)&&policy.allowed.includes('pos');
  if(ownerCash)await p.getByRole('button',{name:/Store cash counter.*Occupied/}).filter({hasText:'₹3,760.00'}).waitFor();
  await verifyCompact(p,width,policy);
  // Each visible workspace expands to exactly its authorized module list.
  const g=p.locator('.workspace-grid details').first();const summary=g.locator('summary');await summary.click();assert.equal(await g.getAttribute('open'),'');assert.deepEqual(await g.locator('.module-link-label').allTextContents(),policy.groups[0].items.map(x=>x.label));await summary.click();
  if(ownerCash&&width===390){const counter=p.getByRole('button',{name:/Store cash counter.*Occupied/});await counter.click();await p.getByText('Recorded expected cash',{exact:true}).waitFor();assert.equal(await counter.getAttribute('aria-expanded'),'true');assert.ok(await p.getByRole('button',{name:/Leave \/ Close counter/}).isVisible());await counter.click();assert.equal(await counter.getAttribute('aria-expanded'),'false');}
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),role+' dashboard overflow '+width);
  if(width<=650){
   const bottom=p.getByRole('navigation',{name:'Command centre navigation'});assert.ok(await bottom.evaluate(e=>getComputedStyle(e).position==='fixed'&&Math.abs(e.getBoundingClientRect().bottom-innerHeight)<=2));
   await p.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight));assert.ok(await bottom.evaluate(e=>Math.abs(e.getBoundingClientRect().bottom-innerHeight)<=2));await p.evaluate(()=>window.scrollTo(0,0));
   assert.equal(await bottom.getByRole('button').count(),4);for(const name of ['Home',...policy.mobile.map(x=>x.label),'More'])assert.equal(await bottom.getByRole('button',{name,exact:true}).count(),1,'accessible mobile button name '+name);await bottom.getByRole('button',{name:'More',exact:true}).click();
   const drawer=p.getByRole('complementary',{name:'Mobile navigation'});await drawer.waitFor();
   assert.equal(await drawer.locator('.mobile-group-toggle').count(),policy.groups.length);for(const group of policy.groups)assert.equal(await drawer.getByRole('button',{name:group.label,exact:true}).count(),1,'accessible workspace group '+group.label);
   await drawer.getByRole('searchbox',{name:'Search modules'}).fill('customer ledger');
   assert.equal(await drawer.getByRole('button',{name:'Customer workspace',exact:true}).count(),Number(policy.tabs.some(x=>x.key==='customerLedger')));
   await drawer.getByRole('button',{name:'Close menu',exact:true}).click();
  }else{
   const sidebar=p.locator('.sidebar');
   const collapse=sidebar.getByRole('button',{name:'Collapse menu',exact:true});
   await collapse.click();assert.ok(await p.locator('.app-frame').evaluate(e=>e.classList.contains('sidebar-collapsed')));
   await sidebar.getByRole('button',{name:'Expand menu',exact:true}).click();
   await sidebar.getByRole('button',{name:'Search all modules',exact:true}).click();
   const drawer=p.getByRole('complementary',{name:'Mobile navigation'});await drawer.waitFor();
   await drawer.getByRole('searchbox',{name:'Search modules'}).fill('customer ledger');
   assert.equal(await drawer.getByRole('button',{name:'Customer workspace',exact:true}).count(),Number(policy.tabs.some(x=>x.key==='customerLedger')));
   await drawer.getByRole('button',{name:'Close menu',exact:true}).click();await drawer.waitFor({state:'hidden'});
  }
  // Every quick card really routes through AppShell's guarded selection, without altering any child APIs.
  await quick.getByRole('button').first().click();await p.getByTestId('fixture-module').waitFor();
  assert.equal(await p.getByTestId('fixture-module').textContent(),policy.daily[0].key);
  const navigate=key=>p.evaluate(key=>window.dispatchEvent(new CustomEvent('wellwith:navigate-module',{detail:{key}})),key);
  await navigate('dashboard');await quick.waitFor();
  // Only the home receivables metric passes the dues-view hint; ordinary
  // customer workspace navigation still opens All customers.
  const dues=p.getByRole('button',{name:/Recorded dues/});
  const canDues=policy.allowed.includes('sales')&&policy.allowed.includes('customerLedger');
  if(canDues)await dues.waitFor();
  assert.equal(await dues.count(),Number(canDues),role+' dues visibility');
  if(canDues){
    await dues.click();await p.getByTestId('fixture-module').filter({hasText:'customerLedger'}).waitFor();
    assert.equal(await p.getByTestId('fixture-module').getAttribute('data-dues-mode'),'dues');
    await navigate('dashboard');await quick.waitFor();await navigate('customerLedger');await p.getByTestId('fixture-module').filter({hasText:'customerLedger'}).waitFor();
    assert.equal(await p.getByTestId('fixture-module').getAttribute('data-dues-mode'),'all');
    await navigate('dashboard');await quick.waitFor();
  }
  // One direct top-level Exhibition entry (including restricted fallback) and no Sales duplicate.
  const expo=policy.groups.find(g=>g.label==='Exhibition');
  if(width<=650){
    await p.getByRole('navigation',{name:'Command centre navigation'}).getByRole('button',{name:'More',exact:true}).click();
    const drawer=p.getByRole('complementary',{name:'Mobile navigation'});const entry=drawer.getByRole('button',{name:'Exhibition',exact:true});
    assert.equal(await entry.count(),Number(!!expo));if(expo){assert.equal(await entry.getAttribute('aria-expanded'),null);await entry.click();await p.getByTestId('fixture-module').waitFor();assert.equal(await p.getByTestId('fixture-module').textContent(),expo.items[0].key);}
    else await drawer.getByRole('button',{name:'Close menu',exact:true}).click();
  }else{
    const entry=p.locator('.sidebar .workspace-group-toggle[title="Exhibition"]');
    assert.equal(await entry.count(),Number(!!expo));assert.equal(await p.locator('.sidebar .workspace-sub-link[title="Exhibition"]').count(),0);
    if(expo){assert.equal(await entry.getAttribute('aria-expanded'),null);await entry.click();await p.getByTestId('fixture-module').waitFor();assert.equal(await p.getByTestId('fixture-module').textContent(),expo.items[0].key);assert.equal(await entry.getAttribute('aria-current'),'page');}
  }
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
 // Browser text-size increase models large accessible text while retaining
 // the real mobile viewport. Layout can switch to one column, not clip names.
 const z=await browser.newPage({viewport:{width:320,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});z.setDefaultTimeout(20000);await z.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await z.goto('http://127.0.0.1:5229/?role=super_admin');await z.getByRole('region',{name:'Quick actions'}).waitFor();await z.getByRole('button',{name:/Store cash counter.*Occupied/}).filter({hasText:'₹3,760.00'}).waitFor();await z.evaluate(()=>document.documentElement.style.fontSize='200%');await verifyCompact(z,320,await z.evaluate(()=>window.__policy),true);await z.close();
 console.log('Calm dashboard: 200% text size reflows without splitting or clipping labels; fixed bottom navigation retains existing safe-area styles.');
}finally{await browser?.close();await vite.close();}
