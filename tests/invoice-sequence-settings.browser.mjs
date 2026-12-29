import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
const pw=await import(process.env.PLAYWRIGHT_CORE_PATH||'playwright-core');const chromium=pw.chromium??pw.default?.chromium;
const port=Number(process.env.SEQUENCE_BROWSER_PORT||5197);
const fixture=`
const role=new URLSearchParams(location.search).get('role')||'super_admin';
const month=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit'}).formatToParts(new Date());const y=Number(month.find(x=>x.type==='year').value)-Number(Number(month.find(x=>x.type==='month').value)<4),fy=y+'-'+String(y+1).slice(-2);
const channels={store:'INV-',online:'ONL-',b2b:'B2B-',exhibition:'EX-'};
const key=c=>'invoiceSequences/'+c+'_'+fy.replace('-','_');
const settings={legalName:'Synthetic Company',registrationType:'unregistered',address:'Synthetic address',stateCode:'29',stateName:'Karnataka',storeInvoicePrefix:'INV-',onlineInvoicePrefix:'ONL-',b2bInvoicePrefix:'B2B-',exhibitionInvoicePrefix:'EX-',invoiceFooter:'Thanks',printerConnection:'system',printerPortLabel:'COM4',printerBaudRate:9600,printerPaperWidthMm:58,paymentMethods:['Cash','UPI'],defaultPaymentMode:'UPI',timeZone:'Asia/Kolkata',financialYearStart:'04-01'};
const data={'users/fixture':{uid:'fixture',role,status:'active'},'users/other':{uid:'other',role:'owner',status:'active'},'businessSettings/invoice':settings,'invoiceSequences/crm_leads_permanent':{lastNumber:18}};
for(const [channel,prefix] of Object.entries(channels)){const invoiceNo=prefix+fy+'/000010';data[key(channel)]={series:channel,financialYear:fy,lastNumber:10,lastInvoiceNo:invoiceNo,lastSaleId:'prior-'+channel};data['sales/prior-'+channel]={invoiceNo,channel,invoiceSequenceId:key(channel).slice(17),invoiceSequenceNumber:10,customerName:'SECRET SYNTHETIC NEVER DISPLAY'};}
const initialCase=new URLSearchParams(location.search).get('case');
if(initialCase==='missing')delete data[key('store')];if(initialCase==='legacy')delete data['sales/prior-store'];
Object.assign(data,JSON.parse(sessionStorage.getItem('fixture-db')||'{}'));const persist=()=>sessionStorage.setItem('fixture-db',JSON.stringify(data));
window.__data=data;window.__key=key;window.__fy=fy;window.__reads=[];window.__writes=[];window.__calls=JSON.parse(sessionStorage.getItem('fixture-calls')||'[]');window.__mode='';
const fail=(message,code)=>Object.assign(Error(message),{code});
const snap=(ref,meta={fromCache:false,hasPendingWrites:false})=>({exists:()=>Object.hasOwn(data,ref),data:()=>structuredClone(data[ref]??{}),metadata:meta,id:ref.split('/').at(-1)});
export const doc=(_db,...p)=>p.join('/'),collection=doc,query=(ref,...filters)=>({ref,filters}),where=(...v)=>v,limit=v=>v,orderBy=(...v)=>v;
export const getDoc=async ref=>snap(ref);
export const getDocFromServer=async ref=>{
 window.__reads.push(ref);
 if(window.__mode==='denied'&&ref==='sales/prior-store')throw fail('Denied prior sale','permission-denied');
 if(window.__mode==='network'&&ref===key('store'))throw fail('Network unavailable','unavailable');
 if(window.__mode==='cached'&&ref==='sales/prior-store')return snap(ref,{fromCache:true,hasPendingWrites:false});
 if(window.__mode==='pending'&&ref===key('store'))return snap(ref,{fromCache:false,hasPendingWrites:true});
 if(window.__mode==='switch'&&ref==='sales/prior-store'){window.__mode='';window.__switch();await new Promise(r=>setTimeout(r,25));}
 return snap(ref);
};
export const getDocs=async()=>({docs:[]}),getCountFromServer=async()=>({data:()=>({count:18})});
export const serverTimestamp=()=>({seconds:Date.now()/1000|0,nanoseconds:0});
export const setDoc=async()=>{throw Error('Unexpected direct write')},updateDoc=setDoc,writeBatch=setDoc;
export const runTransaction=async(_db,handler)=>{
 if(window.__mode==='legacy-race'){window.__mode='';data[key('store')].lastNumber++;persist();}
 const ops=[];await handler({get:async ref=>snap(ref),set:(ref,v)=>ops.push({type:'set',ref,v}),update:(ref,v)=>ops.push({type:'update',ref,v})});
 for(const op of ops){window.__writes.push(op);data[op.ref]=op.type==='set'?op.v:{...data[op.ref],...op.v};}
 if(window.__mode==='init-race'&&ops.some(op=>op.type==='set')){window.__mode='';data[key('store')].lastNumber=1;}
 persist();
};
export const httpsCallable=(_f,name)=>async payload=>{
 window.__calls.push({name,payload:structuredClone(payload)});sessionStorage.setItem('fixture-calls',JSON.stringify(window.__calls));
 if(name!=='advanceExistingInvoiceSequence')throw Error('Unexpected callable '+name);
 if(window.__mode==='reject')throw fail('Server found an existing invoice conflict.','functions/failed-precondition');
 const receipts=JSON.parse(sessionStorage.getItem('fixture-receipts')||'{}');
 const old=receipts[payload.requestId];if(old)return {data:{...old,replayed:true}};
 assertExpected(payload.expectedLast===data[key(payload.channel)].lastNumber);
 const result={sequenceId:key(payload.channel).slice(17),nextNumber:payload.nextNumber,replayed:false};
 data[key(payload.channel)].lastNumber=window.__mode==='later'?payload.nextNumber+2:payload.nextNumber-1;receipts[payload.requestId]=result;sessionStorage.setItem('fixture-receipts',JSON.stringify(receipts));persist();
 if(window.__mode==='switch-lost'){window.__mode='';window.__switch();throw fail('Lost response','functions/unavailable');}
 if(window.__mode==='lost')throw fail('Lost response','functions/unavailable');return {data:result};
};
function assertExpected(x){if(!x)throw Error('Fixture expected a matching reviewed number');}
export const onAuthStateChanged=(auth,cb)=>{queueMicrotask(()=>cb(auth.currentUser));window.__authCallback=cb;return()=>{};};
export const mockAuth={currentUser:{uid:'fixture',getIdTokenResult:async()=>({claims:{role:window.__mode==='claim-loss'?'owner':role}})}};
window.__switch=()=>{mockAuth.currentUser={uid:'other',getIdTokenResult:async()=>({claims:{role:'owner'}})};window.__authCallback?.(mockAuth.currentUser)};window.__back=()=>{mockAuth.currentUser={uid:'fixture',getIdTokenResult:async()=>({claims:{role}})};window.__authCallback?.(mockAuth.currentUser)};
`;
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port,strictPort:true},plugins:[{name:'sequence-settings-fixture',enforce:'pre',resolveId(id){if(['firebase/firestore','firebase/functions','firebase/auth','synthetic-sequence-fixture'].includes(id))return '\0sequence-fixture';},load(id){if(id==='\0sequence-fixture')return fixture;},transform(_source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Settings from './modules/administration/Settings.svelte';import './styles/global.css';import './styles/mobile-foundation.css';document.getElementById('app').innerHTML='<div class="app-frame"><main class="main-area"><div class="page-content" id="fixture"></div></main></div>';mount(Settings,{target:document.getElementById('fixture')});`;
 if(id.endsWith('/services/firebase/client.ts'))return `import {mockAuth} from 'synthetic-sequence-fixture';export const app={},auth=mockAuth,db={},functions={},hasConfig=true;`;
 if(id.endsWith('/services/firebase/componentAuth.ts'))return `import {onAuthStateChanged} from 'firebase/auth';export const observeComponentAuth=onAuthStateChanged;`;
}},svelte()]});await vite.listen();
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
const marker='wellwith-invoice-sequence-recovery-v1:fixture';
async function open(width,q=''){const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(25000);p.on('pageerror',e=>console.error('PAGE ERROR',e.message));await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());await p.goto('http://127.0.0.1:'+port+'/?'+q,{waitUntil:'domcontentloaded'});try{await p.locator('.settings-panel').waitFor();}catch(e){console.error(await p.locator('body').innerText());throw e;}return p;}
async function billing(p,width=390){if(width<=1000)await p.getByLabel('Settings section',{exact:true}).selectOption('billing');else await p.getByRole('button',{name:/^02\s+Billing/}).click();}
const store=p=>p.locator('.invoice-sequence-card').filter({has:p.getByText('Store',{exact:true})}),save=p=>store(p).getByRole('button',{name:'Save next number'}),input=p=>store(p).getByLabel('Set next sequence number'),noWrites=async p=>assert.deepEqual(await p.evaluate(()=>window.__writes),[]);
const mode=(p,v)=>p.evaluate(v=>window.__mode=v,v);
async function submit(p,n=20){await input(p).fill(String(n));await save(p).click();}
async function noCall(p){assert.deepEqual(await p.evaluate(()=>window.__calls),[]);await noWrites(p);}
try{
 for(const width of [320,390,768,1280]){
  const p=await open(width);await billing(p,width);await store(p).waitFor();assert.deepEqual(await p.evaluate(()=>window.__reads),[]);await submit(p,11);
  await p.getByText(/Invoice number request confirmed/).waitFor();const calls=await p.evaluate(()=>window.__calls);assert.equal(calls.length,1);assert.equal(calls[0].name,'advanceExistingInvoiceSequence');assert.equal(calls[0].payload.expectedLast,10);assert.equal(calls[0].payload.nextNumber,11);assert.equal(await p.evaluate(()=>window.__reads.filter(x=>x==='sales/prior-store').length),1);assert.equal(await p.getByText('SECRET SYNTHETIC NEVER DISPLAY').count(),0);await noWrites(p);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));await p.close();
 }
 const owner=await open(390,'role=owner');await billing(owner);assert.equal(await owner.locator('.invoice-sequence-card').count(),0);await noCall(owner);await owner.close();
 const later=await open(390);await billing(later);await mode(later,'later');await submit(later);await later.getByText(/Invoice number request confirmed.*000023/).waitFor();await noWrites(later);await later.close();
 const lost=await open(390);await billing(lost);await mode(lost,'lost');await submit(lost);await lost.getByText(/request awaiting confirmation/).waitFor();await lost.getByText(/outcome not confirmed/).waitFor();assert.ok(await lost.getByRole('button',{name:'Save changes'}).first().isDisabled());const record=await lost.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),marker);assert.equal(record.payload.nextNumber,20);await noWrites(lost);await lost.evaluate(()=>window.__data['users/fixture'].role='owner');await lost.getByRole('button',{name:'Retry same numbering request'}).click();await lost.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Retry same numbering request'&&!b.disabled));assert.equal((await lost.evaluate(()=>window.__calls)).length,1);assert.ok(await lost.evaluate(k=>sessionStorage.getItem(k),marker));await lost.evaluate(()=>window.__data['users/fixture'].role='super_admin');await lost.reload({waitUntil:'domcontentloaded'});await lost.getByRole('button',{name:'Retry same numbering request'}).click();await lost.getByText(/Invoice number request confirmed/).waitFor();const calls=await lost.evaluate(()=>window.__calls);assert.equal(calls.length,2);assert.deepEqual(calls[0].payload,calls[1].payload);assert.equal(await lost.evaluate(k=>sessionStorage.getItem(k),marker),null);await noWrites(lost);await lost.close();
 for(const fault of ['denied','network','cached','pending','claim-loss']){
  const p=await open(390);await billing(p);await mode(p,fault);await submit(p);await p.getByText(/no automatic alternative was sent/).waitFor();await noCall(p);await p.close();
 }
 const offline=await open(390);await billing(offline);await offline.context().setOffline(true);await submit(offline);await offline.getByText(/Connect to the internet to verify/).waitFor();await noCall(offline);await offline.context().setOffline(false);await offline.close();
 const rolled=await open(390);await billing(rolled);await mode(rolled,'switch-lost');await submit(rolled);await rolled.waitForFunction(()=>window.__calls.length===1&&window.__data[window.__key('store')].lastNumber===19);await rolled.getByLabel('Settings section',{exact:true}).waitFor();await rolled.waitForFunction(()=>!document.body.innerText.includes('Super Admin only'));assert.equal(await rolled.getByRole('button',{name:'Retry same numbering request'}).count(),0);const retained=await rolled.evaluate(k=>JSON.parse(sessionStorage.getItem(k)),marker);assert.equal(retained.uid,'fixture');await rolled.evaluate(()=>window.__back());await rolled.getByRole('button',{name:'Retry same numbering request'}).click();await rolled.getByText(/Invoice number request confirmed/).waitFor();const rr=await rolled.evaluate(()=>window.__calls);assert.equal(rr.length,2);assert.deepEqual(rr[0].payload,rr[1].payload);await noWrites(rolled);await rolled.close();
 const corrupt=await open(390);await corrupt.evaluate(k=>sessionStorage.setItem(k,'broken marker'),marker);await corrupt.reload({waitUntil:'domcontentloaded'});await corrupt.getByText(/Invoice numbering recovery storage unavailable/).waitFor();assert.ok(await corrupt.getByRole('button',{name:'Save changes'}).first().isDisabled());await noCall(corrupt);await corrupt.close();
 const otherChannels=await open(1280);await billing(otherChannels,1280);
 for(const [label,channel] of [['B2B','b2b'],['Online / D2C','online'],['Exhibition','exhibition']]){const card=otherChannels.locator('.invoice-sequence-card').filter({has:otherChannels.getByText(label,{exact:true})});await card.getByLabel('Set next sequence number').fill('20');await card.getByRole('button',{name:'Save next number'}).click();await otherChannels.getByText(/Invoice number request confirmed/).waitFor();await otherChannels.waitForFunction(c=>window.__calls.at(-1)?.payload.channel===c,channel);}
 assert.deepEqual((await otherChannels.evaluate(()=>window.__calls)).map(c=>c.payload.channel),['b2b','online','exhibition']);await noWrites(otherChannels);await otherChannels.close();
 const crm=await open(390);await crm.getByLabel('Settings section',{exact:true}).selectOption('lead-numbering');await crm.getByLabel('Set next lead number').fill('20');await crm.getByRole('button',{name:'Save next lead number'}).click();await crm.waitForFunction(()=>window.__data['invoiceSequences/crm_leads_permanent'].lastNumber===19);await crm.waitForFunction(()=>Array.from(document.querySelectorAll('input')).some(i=>i.value==='LD-000020'));assert.deepEqual(await crm.evaluate(()=>window.__calls),[]);assert.equal((await crm.evaluate(()=>window.__writes)).at(-1).ref,'invoiceSequences/crm_leads_permanent');assert.ok(await crm.getByRole('button',{name:'Renumber existing LD leads'}).isVisible());await crm.close();
 const denied=await open(390);await billing(denied);await mode(denied,'reject');await submit(denied);await denied.getByText(/No legacy save was attempted/).waitFor();assert.equal((await denied.evaluate(()=>window.__calls)).length,1);await noWrites(denied);assert.equal(await denied.evaluate(k=>sessionStorage.getItem(k),marker),null);await denied.close();
 const stale=await open(390);await billing(stale);await stale.evaluate(()=>window.__data[window.__key('store')].lastNumber++);await submit(stale);await stale.getByText(/sequence changed or is not a valid existing counter/i).waitFor();await noCall(stale);await stale.close();
 const changed=await open(390);await billing(changed);await changed.getByLabel('Store invoice prefix').fill('NEW-');await submit(changed);await changed.getByText(/Save or discard changed invoice prefixes/).waitFor();await noCall(changed);await changed.close();
 const switched=await open(390);await billing(switched);await mode(switched,'switch');await submit(switched);await switched.getByLabel('Settings section',{exact:true}).waitFor();await switched.waitForFunction(()=>window.__calls.length===0&&window.__writes.length===0);assert.equal(await switched.evaluate(k=>sessionStorage.getItem(k),marker),null);await switched.close();
 for(const type of ['missing','legacy']){
  const p=await open(390,'case='+type);await billing(p);let message='';p.once('dialog',async d=>{message=d.message();await d.dismiss();});await submit(p);await p.getByText(/Legacy numbering not submitted/).waitFor();assert.match(message,/legacy numbering workflow/);await noCall(p);
  p.once('dialog',d=>d.accept());await submit(p);await p.getByText(/Invoice number request confirmed/).waitFor();const writes=await p.evaluate(()=>window.__writes);assert.equal(writes.length,type==='missing'?2:1);assert.equal(writes.at(-1).v.lastNumber,19);assert.deepEqual(await p.evaluate(()=>window.__calls),[]);await p.close();
 }
 const partial=await open(390,'case=missing');await billing(partial);await mode(partial,'init-race');partial.once('dialog',d=>d.accept());await submit(partial);await partial.getByText(/Legacy initialization or adjustment may be incomplete/).waitFor();const partialWrites=await partial.evaluate(()=>window.__writes);assert.equal(partialWrites.length,1);assert.equal(partialWrites[0].type,'set');assert.deepEqual(await partial.evaluate(()=>window.__calls),[]);await partial.close();
 const race=await open(390,'case=legacy');await billing(race);await mode(race,'legacy-race');race.once('dialog',d=>d.accept());await submit(race);await race.getByText(/sequence changed or is not a valid existing counter/i).waitFor();await noCall(race);await race.close();
 console.log('PASS Settings numbering UI: 4 screens and role, exact canonical/no-op, current-next freshness, uid-bound retained request/reload/replay, stale/cache/claim/permission/offline and terminal denial, explicit legacy init/pointer confirmation and concurrent stale guard; no accidental direct fallback');
}finally{await browser.close();await vite.close();}
