// Actual customer workspace components with isolated synthetic staff identities.
// No production Firebase or financial writes: the fixture models a receipt response.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
const geometryMode=process.env.CUSTOMER_HEADER_GEOMETRY;
const screenshotDir=process.env.SCREENSHOT_DIR;
const baseline='f18375683e788ca7b8a1ed1dcee6c47e465cc83a';
const beforeSource=new Map();
if(geometryMode==='before')for(const path of ['src/modules/customers/CustomerMaster.svelte','src/modules/customers/CustomerLedger.svelte','src/modules/customerStore/CustomerStoreMembers.svelte'])beforeSource.set(path,process.env.CUSTOMER_HEADER_BASE_SOURCE?readFileSync(join(process.env.CUSTOMER_HEADER_BASE_SOURCE,path),'utf8'):execFileSync('git',['show',baseline+':'+path],{encoding:'utf8'}));
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=Number(process.env.CUSTOMER_CACHE_BROWSER_PORT||5238);
const fixtures=`
const customer=(id,name,mobile)=>({id,name,mobile,mobileNormalized:mobile,type:'retail',crmSegmentChannel:'store',status:'active',city:'Mangalore',state:'Karnataka'});
let due=1400;
const sale=()=>({id:'sale1',invoiceNo:'ONL-FIX',customerId:'c1',customerName:'Fixture A',customerMobile:'9876500001',status:'completed',paymentMode:'Credit',paymentStatus:due?'unpaid':'paid',channel:'online',total:1400,paidAmount:1400-due,balanceDue:due,creditNoteAmount:0,customerCreditBalance:0,saleDate:'2027-01-02',createdAt:{seconds:1798848000}});
window.__setFixtureDue=(v)=>due=v;
window.__customerReads=[];window.__customerCalls=[];window.__holdDirectory=new URLSearchParams(location.search).has('hold');
export const collection=(_db,...parts)=>parts.join('/'),doc=collection,query=(ref,...filters)=>({ref,filters}),where=(...x)=>x,orderBy=(...x)=>x,limit=(...x)=>x;
const snap=(id,v)=>({id,exists:()=>!!v,data:()=>v??{},metadata:{fromCache:false,hasPendingWrites:false}});
const actor=()=>window.__fixtureActor;
const datasets=()=>({customers:actor()==='B'?[customer('b1','Second actor','9876500099')]:[customer('c1','Fixture A','9876500001'),customer('c2','Fixture zero','9876500002')],sales:actor()==='B'?[]:[sale()],customerReceipts:[],customerCreditNotes:[],leads:[]});
export const getDoc=async(r)=>{if(r.startsWith('users/'))return snap(actor(),{role:'owner',status:'active'});const [table,id]=r.split('/');return snap(id,(datasets()[table]??[]).find(x=>x.id===id));};
export const getDocFromServer=async(r)=>{window.__customerReads.push('doc:'+r);return getDoc(r);};
export const getDocs=async(q)=>{const table=typeof q==='string'?q:q.ref;window.__customerReads.push(table);const rows=[...(datasets()[table]??[])];if(table==='customers'&&window.__denyDirectory)throw Object.assign(Error('Access revoked'),{code:'permission-denied'});if(table==='customers'&&window.__holdDirectory){await new Promise(resolve=>window.__releaseDirectory=resolve);}return {docs:rows.map(x=>snap(x.id,x)),size:rows.length,metadata:{fromCache:false,hasPendingWrites:false}};};export const getDocsFromServer=getDocs;
export const serverTimestamp=()=>({seconds:1});export const setDoc=async()=>{throw Error('Unexpected direct write')},updateDoc=setDoc,runTransaction=setDoc,writeBatch=setDoc;
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));return()=>{};};
export const httpsCallable=(_f,name)=>async(payload)=>{window.__customerCalls.push({name,payload});
 if(name==='listCustomerStoreMembers')return {data:{members:[{customerId:'c1',name:'Fixture member',mobile:'9876500001',crmMobile:'9876500001',email:'fixture@example.invalid',city:'Mangalore',state:'Karnataka',customerType:'retail',channel:'online',signedUpAt:'2027-01-02T08:00:00Z',onboarding:'online',lastUpdatedAt:'',mustChangePin:false,pinHash:'MUST_NOT_RETAIN'},{customerId:'c2',name:'Other member',mobile:'9876500002',customerType:'retail',signedUpAt:'2027-01-01T08:00:00Z',mustChangePin:true,temporaryPin:'MUST_NOT_RETAIN'}],nextCursor:null}};
 if(name==='recordCustomerReceipt'){if(payload.saleId!=='sale1'||payload.amount!==due)throw Error('Wrong synthetic receipt');due=0;return {data:{saved:true,receiptNo:'FIX-REC',invoiceNo:'ONL-FIX'}};}
 if(name==='managePreviousPurchases'&&payload.action==='history')return {data:{rows:[],summary:{}}};
 throw Error('Unexpected callable '+name);
};
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'customer-cache-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth'].includes(id))return '\0customer-cache-data';},load(id){if(id==='\0customer-cache-data')return fixtures;},transform(source,id){
 for(const [path,original] of beforeSource)if(id.endsWith('/'+path))return original;
 if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'A'}},db={},functions={},hasConfig=true;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
 if(id.endsWith('/src/main.ts'))return `import {mount,unmount} from 'svelte';import {SvelteMap} from 'svelte/reactivity';import {auth} from './services/firebase/client';import {customerWorkspaceReadCache as cache} from './services/firebase/customerWorkspaceReadCache';import Directory from './modules/customers/CustomerMaster.svelte';import Ledger from './modules/customers/CustomerLedger.svelte';import Members from './modules/customerStore/CustomerStoreMembers.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';const target=document.getElementById('app');target.classList.add('page-content');window.__fixtureActor='A';const session=new SvelteMap([['staff',{uid:'A',role:'owner'}]]);cache.setSession(session.get('staff'));let current;window.__openWorkspace=async key=>{if(current)await unmount(current);current=mount({directory:Directory,ledger:Ledger,members:Members}[key],{target,props:{readStaffSession:()=>session.get('staff'),...(key==='ledger'?{initialDuesOnly:true}:{})}});};window.__switchActor=(uid,role='owner')=>{window.__fixtureActor=uid;auth.currentUser=uid?{uid}:null;const value=uid?{uid,role}:null;cache.setSession(value);session.set('staff',value);};void window.__openWorkspace('directory');`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
const counts=p=>p.evaluate(()=>Object.fromEntries([...new Set(window.__customerReads)].map(x=>[x,window.__customerReads.filter(v=>v===x).length])));
const memberCalls=p=>p.evaluate(()=>window.__customerCalls.filter(x=>x.name==='listCustomerStoreMembers').length);
const open=(p,key)=>p.evaluate(key=>window.__openWorkspace(key),key);
const make=async(width,suffix='')=>{const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(20000);await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?'+suffix);return p;};
const noOverflow=async p=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
try{
 if(geometryMode){
  assert.ok(screenshotDir,'SCREENSHOT_DIR required for comparable captures');mkdirSync(screenshotDir,{recursive:true});
  const results=[];
  for(const width of [320,390]){
   const p=await make(width);
   for(const [key,root,row] of [['directory','.customer-workspace','.customer-row'],['members','.members-workspace','.member-card'],['ledger','.ledger-workspace','.customer-item']]){
    await open(p,key);await p.locator(row).first().waitFor();await noOverflow(p);
    const measure=()=>p.evaluate(({root,row})=>{const a=document.querySelector(root).getBoundingClientRect(),b=document.querySelector(row).getBoundingClientRect();return {firstRow:Math.round(b.top-a.top),rootWidth:Math.round(a.width),scrollWidth:document.documentElement.scrollWidth,viewport:innerWidth};},{root,row});
    const metrics=await measure();results.push({width,key,...metrics});await p.screenshot({path:join(screenshotDir,geometryMode+'-'+key+'-'+width+'.png'),fullPage:false});
    if(geometryMode==='after'){
     if(key==='directory'){
      const filters=p.getByRole('navigation',{name:'Customer acquisition channels'}).getByRole('button');
      assert.equal(await filters.count(),4);
      const bounds=await filters.evaluateAll(nodes=>nodes.map(el=>({top:Math.round(el.getBoundingClientRect().top),height:el.getBoundingClientRect().height,icon:!!el.querySelector('svg')})));
      assert.equal(new Set(bounds.map(b=>b.top)).size,1,'Four channel buttons must be on one row');assert.ok(bounds.every(b=>b.height>=44&&b.icon),JSON.stringify(bounds));
      assert.equal(await p.getByRole('button',{name:'Add customer',exact:true}).count(),1);assert.equal(await p.getByRole('button',{name:'More',exact:true}).count(),1);
     }
     await p.evaluate(()=>document.documentElement.style.fontSize='200%');await noOverflow(p);
     if(key==='directory'){
      const oversized=await p.evaluate(()=>{const h=document.querySelector('.customer-header h1'),buttons=[...document.querySelectorAll('.segment-tabs button')];return{headingHeight:h.getBoundingClientRect().height,headingLine:parseFloat(getComputedStyle(h).lineHeight),tops:buttons.map(b=>Math.round(b.getBoundingClientRect().top)),widths:buttons.map(b=>Math.round(b.getBoundingClientRect().width))};});
      assert.ok(oversized.headingHeight<=oversized.headingLine+2,JSON.stringify(oversized));assert.equal(new Set(oversized.tops).size,2,'Enlarged type should switch to two sensible filter rows');assert.ok(oversized.widths.every(w=>w>=100),JSON.stringify(oversized));
     }
     await p.screenshot({path:join(screenshotDir,'after-'+key+'-'+width+'-200pct.png'),fullPage:false});
     await p.evaluate(()=>document.documentElement.style.fontSize='');
    }
   }
   await p.close();
  }
  writeFileSync(join(screenshotDir,geometryMode+'-geometry.json'),JSON.stringify(results,null,2));
  if(geometryMode==='after'){
   const old=JSON.parse(readFileSync(join(screenshotDir,'before-geometry.json'),'utf8'));
   for(const after of results){const prev=old.find(x=>x.key===after.key&&x.width===after.width);assert.ok(prev);assert.ok(after.firstRow<prev.firstRow,JSON.stringify({prev,after}));if(after.key==='directory')assert.ok(prev.firstRow-after.firstRow>=45,JSON.stringify({prev,after}));console.log(after.width+'px '+after.key+' first row '+prev.firstRow+' → '+after.firstRow+' px ('+(prev.firstRow-after.firstRow)+' px reclaimed), synthetic same fixture.');}
  }
 }else{
 for(const width of [390,1280]){
  const p=await make(width);await p.locator('.customer-row').first().waitFor();assert.equal(await p.locator('.customer-row').count(),2);assert.deepEqual(await counts(p),{customers:1});assert.equal(await p.evaluate(()=>window.__customerCalls.length),0);await noOverflow(p);
  await open(p,'ledger');await p.getByRole('button',{name:/Dues only 1/}).waitFor();assert.deepEqual(await counts(p),{customers:1,sales:1,customerReceipts:1,customerCreditNotes:1});await noOverflow(p);
  const before=await p.evaluate(()=>performance.now());await open(p,'directory');await p.locator('.customer-row').first().waitFor();await open(p,'ledger');await p.getByRole('button',{name:/Dues only 1/}).waitFor();const remountMs=await p.evaluate(t=>performance.now()-t,before);assert.deepEqual(await counts(p),{customers:1,sales:1,customerReceipts:1,customerCreditNotes:1});
  await open(p,'members');await p.getByRole('button',{name:/Loaded accounts 2/}).waitFor();assert.equal(await memberCalls(p),1);assert.equal(await p.getByText('MUST_NOT_RETAIN',{exact:false}).count(),0);await noOverflow(p);
  await open(p,'members');await p.getByRole('button',{name:/Loaded accounts 2/}).waitFor();assert.equal(await memberCalls(p),1);
  console.log(width+'px: comparable six-mount route sequence old 10 collection queries + 2 member list calls; new 4 collection queries + 1 member call; cached two-tab remount '+Math.round(remountMs)+'ms (synthetic browser only; excludes automatic old hidden detail queries).');
  // Warm data displays immediately; a later verified entry refreshes quietly.
  await p.clock.install({time:new Date()});await p.clock.fastForward(31000);await p.evaluate(()=>window.__holdDirectory=true);await open(p,'directory');await p.waitForFunction(()=>typeof window.__releaseDirectory==='function');assert.ok(await p.locator('.customer-row').first().isVisible());await p.evaluate(()=>{window.__holdDirectory=false;window.__releaseDirectory();});await p.waitForFunction(()=>window.__customerReads.filter(x=>x==='customers').length===2);
  // New receipt uses server-fresh invoice, not stale display.
  await open(p,'ledger');await p.getByRole('button',{name:/Dues only 1/}).waitFor();if(width<=950)await p.locator('.customer-item').first().click();await p.getByLabel('Outstanding invoice').selectOption('sale1');await p.getByLabel('Payment mode').selectOption('Cash');await p.evaluate(()=>window.__setFixtureDue(300));await p.getByRole('button',{name:/Record receipt/}).click();await p.getByText('The invoice balance or customer changed. Review the current balance before recording.').waitFor();assert.equal(await p.evaluate(()=>window.__customerCalls.filter(x=>x.name==='recordCustomerReceipt').length),0);
  if(width<=950&&!(await p.getByLabel('Outstanding invoice').isVisible()))await p.locator('.customer-item').first().click();
  await p.getByLabel('Outstanding invoice').selectOption('sale1');await p.getByLabel('Receipt amount (₹)').fill('300');await p.getByLabel('Payment mode').selectOption('Cash');await p.getByRole('button',{name:/Record receipt/}).click();await p.getByText(/Receipt FIX-REC recorded/).waitFor();assert.equal(await p.evaluate(()=>window.__customerCalls.filter(x=>x.name==='recordCustomerReceipt').length),1);
  await open(p,'ledger');await p.getByRole('button',{name:/Dues only 0/}).waitFor();assert.equal(await p.locator('.customer-item').count(),0);
  // Role/account switch and explicit server denial must never display old cache.
  await open(p,'directory');await p.locator('.customer-row').first().waitFor();await p.evaluate(()=>window.__switchActor('B'));await p.getByRole('button',{name:/Second actor/}).waitFor();assert.equal(await p.getByRole('button',{name:/Fixture A/}).count(),0);
  await p.getByRole('button',{name:'More',exact:true}).click();await p.evaluate(()=>window.__denyDirectory=true);await p.getByRole('button',{name:'↻ Refresh',exact:true}).click();await p.getByText('Access revoked',{exact:true}).waitFor();assert.equal(await p.locator('.customer-row').count(),0);await p.close();
 }
 // Two independently mounted modules attach to one in-flight customer read.
 const d=await make(390,'hold=1');await d.waitForFunction(()=>typeof window.__releaseDirectory==='function');await open(d,'ledger');await d.waitForFunction(()=>window.__customerReads.includes('customerCreditNotes'));assert.equal((await counts(d)).customers,1);
 await d.evaluate(()=>window.__switchActor(null));await d.evaluate(()=>{window.__holdDirectory=false;window.__releaseDirectory();});await d.getByText('Sign in online to view customer balances.',{exact:true}).waitFor();assert.equal(await d.locator('.customer-item').count(),0);
 await d.evaluate(()=>window.__switchActor('B'));await d.getByRole('button',{name:/Dues only 0/}).waitFor();assert.equal(await d.locator('.customer-item').count(),0);assert.equal(await d.getByText('Fixture A',{exact:true}).count(),0);await d.close();
 console.log('Verified in-flight deduplication, quiet refresh, fresh receipt validation, post-write invalidation, scope isolation and late-response rejection.');
 }
}finally{await browser.close();await vite.close();}
