// Synthetic Fulfilment scan-first entry point. No production Firebase, permissions, camera or network calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
import {execFileSync} from 'node:child_process';
const port=5199;
const fixture=`
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic Customer',customerMobile:'9000000000',customerAddress:'Fixture address',shippingAddress:'Fixture address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',shippingPostOffice:'Kadri',total:100,saleDate:'2026-12-28'};
const sales=[{...base,id:'sale-a',invoiceNo:'ONL-FIXTURE-A'},{...base,id:'sale-b',invoiceNo:'ONL-FIXTURE-B'},{...base,id:'sale-c',invoiceNo:'ONL-FIXTURE-C'},{...base,id:'sale-d',invoiceNo:'ONL-FIXTURE-D'}];
const dispatchBase={recipientName:'Synthetic Customer',recipientMobile:'9000000000',addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',postOffice:'Kadri',courier:'India Post',status:'pending',codAmount:0,shippingCharge:0,notes:'',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const dispatch=[{...dispatchBase,id:'sale-a',saleId:'sale-a',invoiceNo:'ONL-FIXTURE-A',trackingNumber:''},{...dispatchBase,id:'sale-b',saleId:'sale-b',invoiceNo:'ONL-FIXTURE-B',trackingNumber:'EA123456785IN'},{...dispatchBase,id:'sale-c',saleId:'sale-c',invoiceNo:'ONL-FIXTURE-C',trackingNumber:'1234567890123'},{...dispatchBase,id:'sale-d',saleId:'sale-d',invoiceNo:'ONL-FIXTURE-D',trackingNumber:'1234567890124'}];
const datasets={sales,dispatchOrders:dispatch};
export const doc=(_db,...p)=>p.join('/');export const collection=doc;export const query=(ref,...filters)=>({ref,filters});export const where=(field,op,value)=>({field,op,value});export const limit=n=>({limit:n});export const serverTimestamp=()=>({seconds:1});export class Timestamp{};
const snap=v=>({id:v?.id,data:()=>v??{},exists:()=>!!v});
export const getDoc=async ref=>ref.startsWith('users/')?snap({role:'owner',status:'active'}):snap((datasets[ref.split('/')[0]]??[]).find(d=>d.id===ref.split('/')[1]));
export const getDocFromServer=async ref=>{window.__serverReads.push(ref);return getDoc(ref);};
export const getDocs=async q=>{const name=typeof q==='string'?q:q.ref;let list=datasets[name]??[];for(const f of q.filters??[])if(f.field)list=list.filter(r=>r[f.field]===f.value);return {docs:list.map(snap),metadata:{fromCache:false,hasPendingWrites:false}};};
export const getDocsFromServer=async q=>{window.__serverReads.push(q);return getDocs(q);};
export const runTransaction=async(_db,fn)=>{const writes=[];const result=await fn({get:getDoc,set:(ref,payload)=>{writes.push({ref,payload});const [name,id]=ref.split('/');if(name!=='dispatchOrders'||ref.split('/').length!==2)throw Error('Unexpected synthetic status/incentive write');const i=dispatch.findIndex(r=>r.id===id);dispatch[i]={...dispatch[i],...payload,id};},update:()=>{throw Error('Unexpected update');}});window.__writes.push(...writes);return result;};
export const httpsCallable=()=>async()=>{throw Error('Unexpected callable');};
`;
const vite=await createServer({configFile:false,optimizeDeps:{exclude:['firebase/firestore','firebase/functions','@zxing/browser']},server:{host:'127.0.0.1',port,strictPort:true},plugins:[{
 name:'india-post-fixture',enforce:'pre',
 resolveId(id){if(id==='firebase/firestore'||id==='firebase/functions')return '\0fixture-data';if(id==='@zxing/browser')return '\0fixture-scan';},
 load(id){if(id==='\0fixture-data')return fixture;if(id==='\0fixture-scan')return `export class BrowserMultiFormatReader{async decodeFromStream(stream,video,callback){window.__scanStarts=(window.__scanStarts??0)+1;window.__emitScan=raw=>callback({getText:()=>raw});return {stop:()=>{window.__stops++;}};}}`;},
 transform(source,id){
  if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Fulfilment from './modules/fulfilment/Fulfilment.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';mount(Fulfilment,{target:document.getElementById('app')});`;
  if(id.endsWith('/services/firebase/client.ts'))return `export const auth={currentUser:{uid:'fixture'}},db={},functions={},hasConfig=true;`;
  if(id.endsWith('/services/firebase/componentAuth.ts'))return `export function observeComponentAuth(auth,cb){queueMicrotask(()=>cb(auth.currentUser));return ()=>{};}`;
 }
},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});
  await p.addInitScript(()=>{window.__writes=[];window.__serverReads=[];window.__stops=0;window.__tracksStopped=0;Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{if(window.__denyCamera)throw new DOMException('Synthetic permission denial','NotAllowedError');return {getTracks:()=>[{stop:()=>window.__tracksStopped++}]};}}});});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  p.on('pageerror',e=>console.error('Synthetic page error:',e.message));p.on('console',m=>{if(m.type()==='error')console.error('Synthetic console:',m.text());});
  await p.goto('http://127.0.0.1:'+port+'/');
  await p.getByRole('button',{name:'Bulk print labels',exact:true}).click();
  const dialog=p.getByRole('dialog',{name:'Bulk India Post labels'});
  const download=dialog.getByRole('button',{name:'Download bulk PDF'});
  assert.equal(await dialog.getByLabel('Label layout').inputValue(),'boxed');await dialog.getByLabel('Label layout').selectOption('full');
  assert.ok(await download.isDisabled());assert.equal(await dialog.getByRole('checkbox').count(),3);
  const checks=dialog.getByRole('checkbox');for(let n=0;n<3;n++)await checks.nth(n).check();
  assert.ok(await dialog.getByText('3 selected · 2 A4 sheets').isVisible());
  await dialog.getByLabel('Final sheet sticker').selectOption('right');
  await dialog.getByRole('button',{name:'Review selected stickers'}).click();
  await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download bulk PDF'&&!b.disabled));
  assert.equal(await p.evaluate(()=>window.__serverReads.length),9);assert.equal(await p.evaluate(()=>window.__writes.length),0);
  await dialog.getByRole('button',{name:'Next sheet'}).click();assert.ok(await dialog.getByText('Sheet 2 of 2').isVisible());
  const downloadPromise=p.waitForEvent('download');await download.click();const file=await downloadPromise,path=await file.path();assert.match(execFileSync('pdfinfo',[path],{encoding:'utf8'}),/Pages:\s+2/);const last=execFileSync('pdftotext',['-f','2','-l','2','-layout',path,'-'],{encoding:'utf8'});assert.ok(last.includes('ONL-FIXTURE-D'));
  assert.equal(await p.evaluate(()=>window.__writes.length),0);
  await dialog.getByLabel('Label layout').selectOption('boxed');assert.ok(await download.isDisabled());
  await dialog.getByRole('button',{name:'Review selected stickers'}).click();await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download bulk PDF'&&!b.disabled));
  assert.equal(await p.evaluate(()=>window.__serverReads.length),18);
  await dialog.getByRole('button',{name:'Next sheet'}).click();
  const compactPromise=p.waitForEvent('download');await download.click();const compactFile=await compactPromise,compactPath=await compactFile.path();assert.match(execFileSync('pdfinfo',[compactPath],{encoding:'utf8'}),/Pages:\s+2/);
  const compactLast=execFileSync('pdftotext',['-f','2','-l','2','-layout',compactPath,'-'],{encoding:'utf8'});assert.ok(compactLast.includes('ONL-FIXTURE-D'));assert.ok(compactLast.includes('1234567890124'));
  assert.equal(await p.evaluate(()=>window.__writes.length),0);
  await dialog.getByLabel('Label layout').selectOption('full');assert.ok(await download.isDisabled());
  await checks.nth(0).uncheck();assert.ok(await download.isDisabled());assert.ok(await dialog.getByText('2 selected · 1 A4 sheets').isVisible());
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));console.log(width+'px bulk selection, fresh review, odd-right PDF and no writes passed');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
