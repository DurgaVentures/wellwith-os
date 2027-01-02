// Synthetic Fulfilment scan-first entry point. No production Firebase, permissions, camera or network calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5198;
const fixture=`
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic Customer',customerMobile:'9000000000',customerAddress:'Fixture address',shippingAddress:'Fixture address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',shippingPostOffice:'Kadri',total:100,saleDate:'2026-12-28'};
const sales=[{...base,id:'sale-a',invoiceNo:'ONL-FIXTURE-A'},{...base,id:'sale-b',invoiceNo:'ONL-FIXTURE-B'},{...base,id:'sale-pos',invoiceNo:'ONL-POS-COD',paymentMode:'COD',total:1400,shippingPostOffice:'',shippingPostOfficeType:'',shippingPostOfficeDeliveryStatus:'',shippingPostOfficeCircle:'',shippingPostOfficeRegion:'',shippingPostOfficeDivision:''}];
const dispatchBase={recipientName:'Synthetic Customer',recipientMobile:'9000000000',addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',postOffice:'Kadri',courier:'India Post',status:'pending',codAmount:0,shippingCharge:0,notes:'',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const dispatch=[{...dispatchBase,id:'sale-a',saleId:'sale-a',invoiceNo:'ONL-FIXTURE-A',trackingNumber:''},{...dispatchBase,id:'sale-b',saleId:'sale-b',invoiceNo:'ONL-FIXTURE-B',trackingNumber:'EA123456785IN',addressLine:'Long locality landmark and apartment wing, '.repeat(7)}];
const datasets={sales,dispatchOrders:dispatch,staffWalletTransactions:[]};let seq=0;
export const doc=(_db,...p)=>p.length?p.join('/'):_db+'/event-'+(++seq);export const collection=doc;export const query=(ref,...filters)=>({ref,filters});export const where=(field,op,value)=>({field,op,value});export const limit=n=>({limit:n});export const serverTimestamp=()=>({seconds:1});export class Timestamp{};
const snap=v=>({id:v?.id,data:()=>v??{},exists:()=>!!v,metadata:{fromCache:false,hasPendingWrites:false}});
export const getDoc=async ref=>ref.startsWith('users/')?snap({role:'owner',status:'active'}):snap((datasets[ref.split('/')[0]]??[]).find(d=>d.id===ref.split('/')[1]));
export const getDocFromServer=getDoc;
export const getDocs=async q=>{const name=typeof q==='string'?q:q.ref;let list=datasets[name]??[];for(const f of q.filters??[])if(f.field)list=list.filter(r=>r[f.field]===f.value);return {docs:list.map(snap),metadata:{fromCache:false,hasPendingWrites:false}};};
export const getDocsFromServer=getDocs;
export const runTransaction=async(_db,fn)=>{const writes=[];const result=await fn({get:getDoc,set:(ref,payload)=>{writes.push({ref,payload});},update:()=>{throw Error('Unexpected sale update');}});for(const {ref,payload} of writes){const [name,id,sub]=ref.split('/');if(name==='dispatchOrders'&&!sub){const i=dispatch.findIndex(r=>r.id===id);const current=i<0?{}:dispatch[i];if(i<0){for(const key of ['postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision'])if(typeof payload[key]!=='string')throw Error('Synthetic missing required postal field '+key);dispatch.push({...payload,id});}else dispatch[i]={...current,...payload,id};}else if(name==='dispatchOrders'&&sub==='statusHistory'){}else if(name==='staffWalletTransactions'){if(datasets.staffWalletTransactions.some(r=>r.id===id))throw Error('Duplicate wallet');datasets.staffWalletTransactions.push({...payload,id});}else throw Error('Unexpected synthetic write '+ref);}window.__writes.push(...writes);return result;};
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
  // First POS COD dispatch has no existing document. Article confirmation only
  // updates the form; actual save creates one dispatch and one status event.
  await dialog.getByRole('button',{name:'Close',exact:true}).click();await p.getByLabel('Search orders').fill('ONL-POS-COD');await p.getByRole('button',{name:width<=950?'Prepare shipment':'Prepare',exact:true}).click();
  await dialog.getByLabel('Sticker sheet / placement').selectOption('left');
  const beforePos=await p.evaluate(()=>window.__writes.length);
  await dialog.getByLabel('Tracking / Consignment number').fill('1234567890123');await dialog.getByRole('button',{name:'Confirm article number'}).click();await dialog.getByText(/already assigned/).waitFor();assert.equal(await p.evaluate(()=>window.__writes.length),beforePos);
  await dialog.getByLabel('Tracking / Consignment number').fill('1234567890127');await dialog.getByRole('button',{name:'Confirm article number'}).click();assert.equal(await p.evaluate(()=>window.__writes.length),beforePos);
  await dialog.getByRole('button',{name:'Save dispatch details'}).click();await p.waitForFunction(n=>window.__writes.length===n+2,beforePos);await download.waitFor({state:'visible'});await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download label PDF'&&!b.disabled));
  const posWrites=(await p.evaluate(()=>window.__writes)).slice(beforePos);assert.equal(posWrites[0].ref,'dispatchOrders/sale-pos');assert.equal(posWrites[0].payload.codAmount,1400);assert.equal(posWrites[0].payload.status,'pending');assert.equal(posWrites[0].payload.trackingNumber,'1234567890127');for(const key of ['postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision'])assert.equal(posWrites[0].payload[key],'');
  assert.match(posWrites[1].ref,/dispatchOrders\/sale-pos\/statusHistory\//);assert.equal(posWrites[1].payload.status,'pending');
  await dialog.getByRole('button',{name:'Save dispatch details'}).click();await p.getByText('Dispatch details saved for ONL-POS-COD.',{exact:true}).waitFor();await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download label PDF'&&!b.disabled));assert.equal(await p.evaluate(()=>window.__writes.length),beforePos+2);
  console.log(width+'px: invalid/duplicate/cancel/manual/confirm/save gate, first POS COD create with optional postal fields, exact same-order retry no duplicate status/incentive');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
