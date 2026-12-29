// Synthetic Fulfilment scan-first entry point. No production Firebase, permissions, camera or network calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5198;
const fixture=`
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic Customer',customerMobile:'9000000000',customerAddress:'Fixture address',shippingAddress:'Fixture address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',shippingPostOffice:'Kadri',total:100,saleDate:'2026-12-28'};
const sales=[{...base,id:'sale-a',invoiceNo:'ONL-FIXTURE-A'},{...base,id:'sale-b',invoiceNo:'ONL-FIXTURE-B'}];
const dispatchBase={recipientName:'Synthetic Customer',recipientMobile:'9000000000',addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',postOffice:'Kadri',courier:'India Post',status:'pending',codAmount:0,shippingCharge:0,notes:'',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const dispatch=[{...dispatchBase,id:'sale-a',saleId:'sale-a',invoiceNo:'ONL-FIXTURE-A',trackingNumber:''},{...dispatchBase,id:'sale-b',saleId:'sale-b',invoiceNo:'ONL-FIXTURE-B',trackingNumber:'EA123456785IN',addressLine:'Long locality landmark and apartment wing, '.repeat(7)}];
const datasets={sales,dispatchOrders:dispatch};
export const doc=(_db,...p)=>p.join('/');export const collection=doc;export const query=(ref,...filters)=>({ref,filters});export const where=(field,op,value)=>({field,op,value});export const limit=n=>({limit:n});export const serverTimestamp=()=>({seconds:1});export class Timestamp{};
const snap=v=>({id:v?.id,data:()=>v??{},exists:()=>!!v});
export const getDoc=async ref=>ref.startsWith('users/')?snap({role:'owner',status:'active'}):snap((datasets[ref.split('/')[0]]??[]).find(d=>d.id===ref.split('/')[1]));
export const getDocFromServer=getDoc;
export const getDocs=async q=>{const name=typeof q==='string'?q:q.ref;let list=datasets[name]??[];for(const f of q.filters??[])if(f.field)list=list.filter(r=>r[f.field]===f.value);return {docs:list.map(snap)};};
export const getDocsFromServer=getDocs;
export const runTransaction=async(_db,fn)=>{const writes=[];await fn({get:getDoc,set:(ref,payload)=>{writes.push({ref,payload});const [name,id]=ref.split('/');if(name!=='dispatchOrders'||ref.split('/').length!==2)throw Error('Unexpected synthetic status/incentive write');const i=dispatch.findIndex(r=>r.id===id);dispatch[i]={...dispatch[i],...payload,id};},update:()=>{throw Error('Unexpected update');}});window.__writes.push(...writes);};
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
  await p.addInitScript(()=>{window.__writes=[];window.__stops=0;window.__tracksStopped=0;Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{if(window.__denyCamera)throw new DOMException('Synthetic permission denial','NotAllowedError');return {getTracks:()=>[{stop:()=>window.__tracksStopped++}]};}}});});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  p.on('pageerror',e=>console.error('Synthetic page error:',e.message));p.on('console',m=>{if(m.type()==='error')console.error('Synthetic console:',m.text());});
  await p.goto('http://127.0.0.1:'+port+'/');
  try{await p.getByLabel('Search orders').fill('ONL-FIXTURE-A',{timeout:20000});}catch(e){console.error('Synthetic page body:',await p.locator('body').innerText());throw e;}
  const manage=p.getByRole('button',{name:width<=950?'Manage shipment':'Manage',exact:true});await manage.click();
  const dialog=p.getByRole('dialog',{name:'Dispatch order details'});
  const download=dialog.getByRole('button',{name:'Download label PDF'});assert.ok(await download.isDisabled());assert.equal(await dialog.getByLabel('Label layout').inputValue(),'boxed');
  const scan=dialog.getByRole('button',{name:'Scan India Post sticker'});await p.evaluate(()=>window.__denyCamera=true);await scan.click();await dialog.getByText(/Camera unavailable/).waitFor();await p.evaluate(()=>window.__denyCamera=false);await scan.click();
  await p.waitForFunction(()=>typeof window.__emitScan==='function');
  await p.evaluate(()=>window.__emitScan('https://invalid'));assert.ok(await dialog.getByText(/13-character article number/).isVisible());
  await p.evaluate(()=>window.__emitScan('EA123456785IN'));assert.ok(await dialog.getByText(/already assigned/).isVisible());
  await dialog.getByRole('button',{name:'Stop camera'}).click();await p.evaluate(()=>window.__emitScan('EA987654325IN'));
  assert.equal(await dialog.getByLabel('Tracking / Consignment number').inputValue(),'');
  assert.ok(await p.evaluate(()=>window.__tracksStopped>0));
  await scan.click();await p.waitForFunction(()=>window.__scanStarts===2);await p.evaluate(()=>window.__emitScan('EA987654325IN'));
  await p.waitForFunction(()=>document.querySelector('input[placeholder="Scan or enter courier tracking number"]').value==='EA987654325IN');
  assert.ok(await download.isDisabled());await dialog.getByLabel('Tracking / Consignment number').fill('1234567890123');
  await dialog.getByRole('button',{name:'Confirm article number'}).click();assert.ok(await download.isDisabled());
  await dialog.getByRole('button',{name:'Save dispatch details'}).click();await download.waitFor({state:'visible'});await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download label PDF'&&!b.disabled));
  assert.ok(await download.isEnabled());const writes=await p.evaluate(()=>window.__writes);assert.equal(writes.length,1);assert.equal(writes[0].ref,'dispatchOrders/sale-a');assert.equal(writes[0].payload.status,'pending');assert.equal(writes[0].payload.trackingNumber,'1234567890123');
  await dialog.getByLabel('Label layout').selectOption('boxed');assert.ok(await download.isEnabled());
  const compactDownload=p.waitForEvent('download');await download.click();const compactFile=await compactDownload;assert.ok(compactFile.suggestedFilename().endsWith('.pdf'));assert.equal(await p.evaluate(()=>window.__writes.length),1);
  await dialog.getByLabel('Sticker sheet / placement').selectOption('two');assert.ok(await download.isDisabled());
  await dialog.getByLabel('Second saved order (right sticker)').selectOption('sale-b');p.once('dialog',d=>d.accept());await dialog.getByRole('button',{name:'Confirm second physical sticker'}).click();assert.ok(await download.isEnabled());assert.equal(await p.evaluate(()=>window.__writes.length),1);
  await download.click();await dialog.getByText(/Choose Full A5; no delivery details have been removed/).waitFor();assert.equal(await p.evaluate(()=>window.__writes.length),1);
  await dialog.getByLabel('Label layout').selectOption('full');assert.ok(!await dialog.getByText(/Choose Full A5; no delivery details have been removed/).isVisible());
  const fallbackPromise=p.waitForEvent('download');await download.click();await fallbackPromise;assert.equal(await p.evaluate(()=>window.__writes.length),1);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log(width+'px: invalid/duplicate/cancel/manual/confirm/save gate, no status/incentive mutation');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
