// Synthetic Fulfilment scan-first entry point. No production Firebase, permissions, camera or network calls.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const port=5198;
const fixture=`
const base={channel:'online',status:'completed',paymentMode:'UPI',customerName:'Synthetic Customer',customerMobile:'9000000000',customerAddress:'Fixture address',shippingAddress:'Fixture address',shippingCity:'Mangaluru',shippingState:'Karnataka',shippingPincode:'575002',shippingPostOffice:'Kadri',total:100,saleDate:'2026-12-28'};
const sales=[{...base,id:'sale-a',invoiceNo:'ONL-FIXTURE-A',sourceOrderId:'app-a',sourcePaymentId:'payment-a'},{...base,id:'sale-b',invoiceNo:'ONL-FIXTURE-B'},{...base,id:'sale-pos',invoiceNo:'ONL-POS-COD',paymentMode:'COD',total:1400,shippingPostOffice:'',shippingPostOfficeType:'',shippingPostOfficeDeliveryStatus:'',shippingPostOfficeCircle:'',shippingPostOfficeRegion:'',shippingPostOfficeDivision:''}];
const dispatchBase={recipientName:'Synthetic Customer',recipientMobile:'9000000000',addressLine:'Fixture address',city:'Mangaluru',state:'Karnataka',pincode:'575002',postOffice:'Kadri',courier:'India Post',status:'pending',codAmount:0,shippingCharge:0,notes:'',rtoReason:'',rtoStatus:'not_started',rtoTrackingNumber:'',rtoReceivedCondition:'',rtoStockDisposition:'',rtoRemarks:''};
const dispatch=[{...dispatchBase,id:'sale-a',saleId:'sale-a',invoiceNo:'ONL-FIXTURE-A',sourceOrderId:'app-a',sourceType:'customer_store_order',status:'packed',trackingNumber:''},{...dispatchBase,id:'sale-b',saleId:'sale-b',invoiceNo:'ONL-FIXTURE-B',trackingNumber:'EA123456785IN',addressLine:'Long locality landmark and apartment wing, '.repeat(7)}];
const datasets={sales,dispatchOrders:dispatch,staffWalletTransactions:[]};window.__getDispatch=id=>dispatch.find(r=>r.id===id);window.__countWallet=()=>datasets.staffWalletTransactions.length;let seq=0;
export const doc=(_db,...p)=>p.length?p.join('/'):_db+'/event-'+(++seq);export const collection=doc;export const query=(ref,...filters)=>({ref,filters});export const where=(field,op,value)=>({field,op,value});export const limit=n=>({limit:n});export const orderBy=(field,direction)=>({orderBy:field,direction});export const serverTimestamp=()=>({seconds:1});export class Timestamp{};
const snap=v=>({id:v?.id,data:()=>v??{},exists:()=>!!v,metadata:{fromCache:false,hasPendingWrites:false}});
export const getDoc=async ref=>ref.startsWith('users/')?snap({role:'owner',status:'active'}):snap((datasets[ref.split('/')[0]]??[]).find(d=>d.id===ref.split('/')[1]));
export const getDocFromServer=getDoc;
export const getDocs=async q=>{const name=typeof q==='string'?q:q.ref;let list=datasets[name]??[];if(name.endsWith('/statusHistory')){window.__historyReads.push({name,filters:q.filters});if(window.__denyHistory)throw Error('Synthetic history denied');list=name==='dispatchOrders/sale-a/statusHistory'?[{id:'fixture-event',status:'packed',previousStatus:'pending',actorName:'Synthetic packer',createdAt:{seconds:1}}]:[];}for(const f of q.filters??[])if(f.field)list=list.filter(r=>r[f.field]===f.value);if(window.__offlineQuery&&name==='dispatchOrders'&&(q.filters??[]).some(f=>f.field==='trackingNumber'))throw Error('Synthetic offline');return {docs:list.map(snap),metadata:{fromCache:false,hasPendingWrites:false}};};
export const getDocsFromServer=getDocs;
export const runTransaction=async(_db,fn)=>{if(window.__denyTransaction)throw Error('Synthetic permission denied');const writes=[];const result=await fn({get:getDoc,set:(ref,payload)=>{writes.push({ref,payload});},update:()=>{throw Error('Unexpected sale update');}});for(const {ref,payload} of writes){const [name,id,sub]=ref.split('/');if(name==='dispatchOrders'&&!sub){const i=dispatch.findIndex(r=>r.id===id);const current=i<0?{}:dispatch[i];if(i<0){for(const key of ['postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision'])if(typeof payload[key]!=='string')throw Error('Synthetic missing required postal field '+key);dispatch.push({...payload,id});}else dispatch[i]={...current,...payload,id};}else if(name==='dispatchOrders'&&sub==='statusHistory'){}else if(name==='staffWalletTransactions'){if(datasets.staffWalletTransactions.some(r=>r.id===id))throw Error('Duplicate wallet');datasets.staffWalletTransactions.push({...payload,id});}else throw Error('Unexpected synthetic write '+ref);}window.__writes.push(...writes);return result;};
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
 for(const width of [320,375,390,430,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});
  await p.addInitScript(()=>{window.__writes=[];window.__historyReads=[];window.__stops=0;window.__tracksStopped=0;Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{if(window.__denyCamera)throw new DOMException('Synthetic permission denial','NotAllowedError');return {getTracks:()=>[{stop:()=>window.__tracksStopped++}]};}}});});
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  p.on('pageerror',e=>console.error('Synthetic page error:',e.message));p.on('console',m=>{if(m.type()==='error')console.error('Synthetic console:',m.text());});
  await p.goto('http://127.0.0.1:'+port+'/');
  const search=p.getByLabel('Search orders');await search.fill('ONL-FIXTURE-A',{timeout:20000});
  const manage=()=>p.getByRole('button',{name:width<=950?'Manage shipment':'Manage',exact:true});
  await manage().click();const details=p.getByRole('dialog',{name:'Dispatch order details'});const scanDialog=p.getByRole('dialog',{name:'Scan & dispatch'});
  assert.equal(await p.evaluate(()=>window.__historyReads.length),0,'history is not loaded on opening shipment');
  const address=details.getByRole('region',{name:'Delivery address'});
  assert.equal(await address.getByLabel('Recipient name *',{exact:true}).count(),0,'address inputs hidden by default');
  assert.match(await address.innerText(),/Synthetic Customer.*9000000000/s);
  assert.equal(await details.getByRole('list',{name:'Shipment stages'}).locator('[aria-current=step]').innerText(),'2\nPacked');
  await address.getByRole('button',{name:'Edit',exact:true}).click();
  const recipient=address.getByLabel('Recipient name *',{exact:true});assert.equal(await recipient.inputValue(),'Synthetic Customer');
  await recipient.fill('Synthetic edited name');assert.ok(await details.getByRole('button',{name:'Scan & dispatch',exact:true}).isDisabled(),'unsaved address edits cannot silently be discarded by switching to scan');
  assert.match(await details.locator('.shipment-foot').innerText(),/Unsaved changes/);
  await recipient.fill('Synthetic Customer');await address.getByRole('button',{name:'Hide form',exact:true}).click();assert.equal(await recipient.count(),0);assert.equal(await p.evaluate(()=>window.__writes.length),0);
  const bounds=await details.evaluate(d=>{const body=d.querySelector('.shipment-body'),foot=d.querySelector('.shipment-foot'),f=foot.getBoundingClientRect(),b=body.getBoundingClientRect();return {footerBottom:f.bottom,footerTop:f.top,bodyBottom:b.bottom,bodyOverflow:body.scrollWidth<=body.clientWidth+2,width:innerWidth,height:innerHeight};});
  assert.ok(bounds.footerBottom<=bounds.height+2&&bounds.bodyBottom<=bounds.footerTop+2&&bounds.bodyOverflow,'sticky controls visible, no body width overflow');
  const footerTopBefore=await details.locator('.shipment-foot').evaluate(el=>el.getBoundingClientRect().top);
  await details.locator('.shipment-body').evaluate(el=>el.scrollTop=el.scrollHeight);const footerTopAfter=await details.locator('.shipment-foot').evaluate(el=>el.getBoundingClientRect().top);assert.ok(Math.abs(footerTopBefore-footerTopAfter)<2,'action bar remains stationary while body scrolls');

  await p.evaluate(()=>window.__denyHistory=true);await details.getByText('Shipment history',{exact:true}).click();await details.getByRole('alert').filter({hasText:'Shipment history unavailable'}).waitFor();
  await p.evaluate(()=>window.__denyHistory=false);await details.getByRole('button',{name:'Retry shipment history'}).click();await details.getByText(/Synthetic packer/).waitFor();const historyReads=await p.evaluate(()=>window.__historyReads);assert.deepEqual(historyReads,[{name:'dispatchOrders/sale-a/statusHistory',filters:[{orderBy:'createdAt',direction:'desc'},{limit:50}]},{name:'dispatchOrders/sale-a/statusHistory',filters:[{orderBy:'createdAt',direction:'desc'},{limit:50}]}]);
  await details.getByText('Shipment history',{exact:true}).click();
  assert.ok(await details.getByRole('button',{name:'Download label PDF'}).isDisabled());assert.ok(await details.getByRole('button',{name:'Scan & dispatch',exact:true}).isVisible());assert.equal(await details.getByLabel('Tracking / Consignment number').getAttribute('readonly'),'');
  await details.getByRole('button',{name:'Scan & dispatch',exact:true}).click();const scan=scanDialog.getByRole('button',{name:'Scan India Post sticker'});
  await p.evaluate(()=>window.__denyCamera=true);await scan.click();await scanDialog.getByText(/Camera unavailable/).waitFor();await p.evaluate(()=>window.__denyCamera=false);await scan.click();
  await p.waitForFunction(()=>typeof window.__emitScan==='function');await p.evaluate(()=>window.__emitScan('https://invalid'));await scanDialog.getByText(/13-character article number/).waitFor();
  await p.evaluate(()=>window.__emitScan('EA123456785IN'));await scanDialog.getByText(/already assigned/).waitFor();
  await scanDialog.getByRole('button',{name:'Stop camera'}).click();await p.evaluate(()=>window.__emitScan('1234567890123'));
  assert.equal(await p.evaluate(()=>window.__writes.length),0);assert.equal(await scanDialog.getByLabel('Tracking / Consignment number').inputValue(),'');assert.ok(await p.evaluate(()=>window.__tracksStopped>0));
  // Manual validates same source; invalid checksum and backend failures never advance.
  await scanDialog.getByLabel('Tracking / Consignment number').fill('EA987654325IN');await scanDialog.getByRole('button',{name:'Scan & dispatch',exact:true}).click();await scanDialog.getByText(/unexpected check digit/).waitFor();
  await scanDialog.getByLabel('Tracking / Consignment number').fill('1234567890123');await p.evaluate(()=>window.__offlineQuery=true);await scanDialog.getByRole('button',{name:'Scan & dispatch',exact:true}).click();await scanDialog.getByText(/Synthetic offline/).waitFor();await p.evaluate(()=>{window.__offlineQuery=false;window.__denyTransaction=true;});
  await scanDialog.getByRole('button',{name:'Scan & dispatch',exact:true}).click();await scanDialog.getByText(/Synthetic permission denied/).waitFor();assert.deepEqual(await p.evaluate(()=>[window.__getDispatch('sale-a').status,window.__writes.length]),['packed',0]);await p.evaluate(()=>window.__denyTransaction=false);
  // Physical camera scan directly commits through existing transaction, no confirm/save.
  await scan.click();await p.waitForFunction(()=>window.__scanStarts===2);await p.evaluate(()=>window.__emitScan('1234567890123'));await p.waitForFunction(()=>window.__getDispatch('sale-a')?.status==='dispatched');
  const writes=await p.evaluate(()=>window.__writes);assert.equal(writes.length,3);assert.equal(writes[0].ref,'dispatchOrders/sale-a');assert.equal(writes[0].payload.status,'dispatched');assert.equal(writes[0].payload.trackingNumber,'1234567890123');assert.match(writes[1].ref,/statusHistory/);assert.equal(writes[2].ref,'staffWalletTransactions/dispatch_sale-a');assert.equal(await p.evaluate(()=>window.__countWallet()),1);
  await details.waitFor();const download=details.getByRole('button',{name:'Download label PDF'});await p.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Download label PDF'&&!b.disabled));
  assert.equal(await details.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0);const compactDownload=p.waitForEvent('download');await download.click();assert.ok((await compactDownload).suggestedFilename().endsWith('.pdf'));assert.equal(await p.evaluate(()=>window.__writes.length),3);
  await details.getByText('Label layout & sticker placement',{exact:true}).click();await details.getByLabel('Sticker sheet / placement').selectOption('two');assert.ok(await download.isDisabled());await details.getByLabel('Second saved order (right sticker)').selectOption('sale-b');p.once('dialog',d=>d.accept());await details.getByRole('button',{name:'Confirm second physical sticker'}).click();assert.ok(await download.isEnabled());
  await download.click();await details.getByText(/Choose Full A5; no delivery details have been removed/).waitFor();await details.getByLabel('Label layout').selectOption('full');const fallbackPromise=p.waitForEvent('download');await download.click();await fallbackPromise;assert.equal(await p.evaluate(()=>window.__writes.length),3);
  // POS-only COD starts without dispatch: no scan before packing, first pack uses existing exact schema.
  await details.getByRole('button',{name:'Close',exact:true}).click();await search.fill('ONL-POS-COD');await p.getByRole('button',{name:width<=950?'Prepare shipment':'Prepare',exact:true}).click();
  assert.equal(await p.evaluate(()=>window.__historyReads.length),2);await details.getByText('Shipment history',{exact:true}).click();await details.getByText('No recorded shipment history.',{exact:true}).waitFor();assert.equal(await p.evaluate(()=>window.__historyReads.at(-1).name),'dispatchOrders/sale-pos/statusHistory');await details.getByText('Shipment history',{exact:true}).click();
  assert.match(await details.getByRole('region',{name:'Shipment progress'}).innerText(),/COD amount.*₹1,400/s);assert.equal(await details.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0);await details.getByLabel('Dispatch status').selectOption('packed');await details.getByRole('button',{name:'Save dispatch details'}).click();await p.waitForFunction(()=>window.__getDispatch('sale-pos')?.status==='packed');
  const posPack=(await p.evaluate(()=>window.__writes)).slice(3);assert.equal(posPack.length,2);assert.equal(posPack[0].payload.codAmount,1400);assert.equal(posPack[0].payload.trackingNumber,'');for(const key of ['postOfficeType','postOfficeDeliveryStatus','postOfficeCircle','postOfficeRegion','postOfficeDivision'])assert.equal(posPack[0].payload[key],'');assert.equal(posPack[1].payload.status,'packed');
  // Save closes details for standalone until reopened. Reopen exact same packed POS order.
  await p.waitForFunction(()=>!document.querySelector('dialog[aria-label="Dispatch order details"]'));await manage().click();await details.getByRole('button',{name:'Scan & dispatch',exact:true}).click();
  await scanDialog.getByLabel('Tracking / Consignment number').fill('1234567890123');await scanDialog.getByRole('button',{name:'Scan & dispatch',exact:true}).click();await scanDialog.getByText(/already assigned/).waitFor();assert.equal(await p.evaluate(()=>window.__writes.length),5);
  await scanDialog.getByLabel('Tracking / Consignment number').fill('1234567890127');await scanDialog.getByRole('button',{name:'Scan & dispatch',exact:true}).click();await p.waitForFunction(()=>window.__getDispatch('sale-pos')?.status==='dispatched');const post=(await p.evaluate(()=>window.__writes)).slice(5);assert.equal(post.length,3);assert.equal(post[0].payload.codAmount,1400);assert.equal(post[0].payload.trackingNumber,'1234567890127');assert.equal(post[1].payload.status,'dispatched');assert.equal(post[2].payload.amount,35);assert.equal(await p.evaluate(()=>window.__countWallet()),2);
  await details.waitFor();assert.equal(await details.getByRole('button',{name:'Scan & dispatch',exact:true}).count(),0);assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2));
  console.log(width+'px: packed-only camera and manual, invalid/duplicate/offline/permission denial no writes, exact App/POS dispatch and COD/label preservation');await p.close();
 }
}finally{await browser.close();await vite.close();}
