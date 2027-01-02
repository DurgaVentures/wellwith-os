// Synthetic App Orders visual regression. No Firebase connections or production operations.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const base={customerId:'fixture',customerMobile:'9999900000',items:[{productId:'p',sku:'FIX',name:'Fixture product',quantity:2,unitPrice:100,lineTotal:200,gstRate:5}],total:200,deliveryAddress:'Synthetic address, Bengaluru',paymentStatus:'captured',paymentMethod:'upi',orderType:'paid_online_order',staffNote:'',createdAt:'2026-12-25T04:00:00Z'};
const fixtures=[
 {...base,id:'new-1',customerName:'New customer',status:'paid_pending_stock_check',createdAt:'2026-12-25T05:00:00Z'},
 {...base,id:'contact-1',customerName:'Contact customer',status:'contact_customer'},
 {...base,id:'pre-1',customerName:'Prebook customer',status:'accepted',procurementStatus:'pending',invoiceNo:'ONL-FIXTURE-1',saleId:'sale-pre-1',procurementShortfalls:[{productId:'p',productName:'Fixture product',sku:'FIX',orderedQuantity:2,allocatedQuantity:1,pendingQuantity:1}]},
 {...base,id:'ready-1',customerName:'Ready customer',status:'ready_to_pack',invoiceNo:'ONL-FIXTURE-2',saleId:'sale-ready-1'},
 {...base,id:'delivered-1',customerName:'Delivered customer',status:'delivered',invoiceNo:'ONL-FIXTURE-3',saleId:'sale-delivered-1',trackingNumber:'SYNTHETIC'},
 {...base,id:'unpaid-1',customerName:'Unpaid excluded',status:'paid_pending_stock_check',paymentStatus:'pending'}
];
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5176,strictPort:true},plugins:[{name:'app-orders-isolated',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Orders from './modules/customerStore/AppOrders.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame"><aside class="sidebar"></aside><main class="main-area"><header class="topbar">WELLWITH OS</header><section class="page-content" id="fixture"></section></main></div>';mount(Orders,{target:document.getElementById('fixture')});`;
 if(id.endsWith('/modules/customerStore/staffOrderPush.ts'))return source.replace("import {httpsCallable} from 'firebase/functions';","const httpsCallable=()=>async(data:any)=>{(window as any).__alertCalls.push(data);if(data.action==='register'&&(window as any).__alertCalls.filter((x:any)=>x.action==='register').length===1)throw Error('Synthetic lost response');return {data:{enabled:data.action==='register'||data.action==='status'}};};").replace("import {getMessaging,getToken,isSupported} from 'firebase/messaging';","const getMessaging=(_:any)=>({}),getToken=async()=> 'synthetic-browser-token-abcdefghijklmnopqrstuvwxyz1234567890',isSupported=async()=>true;").replace("import {app,auth,functions} from '../../services/firebase/client';","const app={},auth={currentUser:{uid:'fixture-owner'}},functions={};");
 if(id.endsWith('/modules/customerStore/AppOrders.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';","const httpsCallable=(_:unknown,name:string)=>async (data:any)=>{ (window as any).__calls.push({name,data}); if(name==='manageOnlineOrders'&&data.action==='list')return {data:{orders:structuredClone((window as any).__orders)}}; if(name==='acceptPaidOnlineOrder'){const order=(window as any).__orders.find((o:any)=>o.id===data.orderId);order.status='accepted';order.invoiceNo='ONL-SYNTHETIC';order.saleId='online_'+order.id;return {data:{invoiceNo:'ONL-SYNTHETIC'}};} throw new Error('Unexpected synthetic mutation');};").replace("import { auth, db, functions } from '../../services/firebase/client';","const functions={},db={},auth={currentUser:{uid:'fixture'}};").replace("import { collection,doc,getDocFromServer,getDocsFromServer,query,where,limit } from 'firebase/firestore';", "const collection=(_:any,key:string)=>key,doc=(_:any,key:string,id:string)=>({key,id}),query=(key:string,..._clauses:any[])=>key,where=(...a:any[])=>a,limit=(n:number)=>n,getDocFromServer=async()=>({exists:()=>true,data:()=>({status:'active',role:'owner'})}),getDocsFromServer=async(key:string)=>{const rows=key==='sales'?(window as any).__orders.filter((o:any)=>o.saleId&&o.invoiceNo).map((o:any)=>({id:o.saleId,data:()=>({channel:'online',status:'completed',sourceOrderId:o.id,invoiceNo:o.invoiceNo,total:o.total})})):[];return {docs:rows,size:rows.length};};");
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});
try{
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.addInitScript(orders=>{window.__orders=orders;window.__calls=[];window.__navigation=[];window.addEventListener('wellwith:navigate-module',e=>window.__navigation.push(e.detail));window.__alertCalls=[];window.__alertPermission='denied';const cacheOpen=caches.open.bind(caches);let first=true;Object.defineProperty(caches,'open',{configurable:true,value:async name=>{if(name==='wellwith-staff-order-push-v1'&&first){first=false;await new Promise(resolve=>window.__finishAlertRead=resolve);throw Error('Synthetic binding read failed');}return cacheOpen(name);}});Object.defineProperty(Notification,'permission',{configurable:true,get:()=>window.__alertPermission});Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>window.__alertPermission});Object.defineProperty(navigator.serviceWorker,'ready',{value:Promise.resolve({})});},fixtures);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5176/',{waitUntil:'domcontentloaded',timeout:90000});
  const list=p.getByRole('region',{name:'App order list'}),detail=p.getByRole('region',{name:'Order details'}),stages=p.getByRole('navigation',{name:'Order stages'});
  const rows=list.locator('.order');await rows.first().waitFor();
  assert.equal(await rows.count(),2);
  const checking=p.getByRole('button',{name:'Checking order alerts',exact:true});await checking.waitFor();assert.ok(await checking.isDisabled());assert.equal(await checking.getAttribute('aria-busy'),'true');assert.equal(await checking.locator('.alert-state').innerText(),'…');await p.waitForFunction(()=>typeof window.__finishAlertRead==='function');await p.evaluate(()=>window.__finishAlertRead());await p.getByText('Synthetic binding read failed',{exact:true}).waitFor();
  const enable=p.getByRole('button',{name:'Enable order alerts',exact:true});await enable.waitFor();assert.equal(await enable.getAttribute('aria-pressed'),'false');assert.equal(await enable.locator('.alert-state').innerText(),'OFF');assert.equal(await enable.locator('small').innerText(),'This device');assert.match(await enable.getAttribute('title'),/WhatsApp changes may require re-enabling/);assert.ok(await enable.isEnabled());await enable.click();await p.getByText('Notification permission was not granted.',{exact:true}).waitFor();assert.equal((await p.evaluate(()=>window.__alertCalls)).length,0);await p.evaluate(()=>window.__alertPermission='granted');await enable.click();await p.getByText('Synthetic lost response',{exact:true}).waitFor().catch(async e=>{console.error('Synthetic alert state',await p.locator('.order-alert-control').innerText(),await p.evaluate(()=>({permission:Notification.permission,calls:window.__alertCalls,secure:window.isSecureContext})));throw e;});await enable.click();
  const disable=p.getByRole('button',{name:'Disable order alerts',exact:true});await disable.waitFor();assert.equal(await disable.getAttribute('aria-pressed'),'true');assert.equal(await disable.locator('.alert-state').innerText(),'ON');assert.equal(await disable.locator('small').innerText(),'This device');const bell=await disable.boundingBox(),refresh=await p.getByRole('button',{name:'Refresh app orders'}).boundingBox(),head=await p.locator('.heading').boundingBox();assert.ok(bell&&refresh&&head&&bell.width>=44&&bell.height>=44&&Math.abs(bell.y-refresh.y)<=2&&head.height<=60,'compact alert and refresh share header at '+width+'px: '+JSON.stringify({bell,refresh,head}));assert.equal(await p.locator('.alert-message').count(),0);const sent=await p.evaluate(()=>window.__alertCalls);assert.equal(sent.length,2);assert.deepEqual(sent[0],sent[1]);assert.equal(await p.evaluate(async()=>!!await (await caches.open('wellwith-staff-order-push-v1')).match('/__wellwith_staff_order_push_binding__')),true);
  await disable.click();await enable.waitFor();assert.equal(await enable.locator('.alert-state').innerText(),'OFF');assert.equal(await enable.getAttribute('aria-pressed'),'false');assert.equal(await p.evaluate(async()=>!!await (await caches.open('wellwith-staff-order-push-v1')).match('/__wellwith_staff_order_push_binding__')),false);
  assert.match(await rows.first().innerText(),/New customer/);
  const box=await rows.first().boundingBox();assert.ok(box&&box.y<420,'first order begins too low at '+width+'px: '+box?.y);
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'horizontal overflow '+width);
  if(width<=1000)assert.equal(await detail.isVisible(),false);
  await stages.getByRole('button',{name:'Pre-bookings 1',exact:true}).click();assert.equal(await rows.count(),1);
  await rows.first().click();assert.ok(await detail.isVisible());
  assert.ok(await detail.getByText('Warehouse pre-booking',{exact:true}).isVisible());
  assert.ok(await detail.getByRole('button',{name:'Use other stock & move to Ready to Pack'}).isDisabled());
  if(width<=1000){assert.equal(await list.isVisible(),false);await detail.getByRole('button',{name:'Back to orders'}).click();assert.ok(await list.isVisible());}
  await stages.getByRole('button',{name:'All orders 5',exact:true}).click();assert.equal(await rows.count(),5);
  await p.getByRole('textbox',{name:'Search app orders'}).fill('Delivered customer');assert.equal(await rows.count(),1);
  await rows.first().click();const label=detail.getByRole('button',{name:'Scan sticker & generate A5 India Post label'});assert.ok(await label.isVisible());await label.click();assert.deepEqual(await p.evaluate(()=>window.__navigation),[{key:'fulfilment'}]);assert.match(await detail.locator('.payment').filter({hasText:'Courier tracking'}).innerText(),/SYNTHETIC/);
  if(width<=1000)await detail.getByRole('button',{name:'Back to orders'}).click();
  await p.getByRole('button',{name:'Clear order search'}).click();
  await stages.getByRole('button',{name:'New 2',exact:true}).click();
  await rows.first().click();
  await detail.locator('textarea').fill('Synthetic acceptance note');
  await detail.getByRole('button',{name:'Accept & Generate ONL Invoice'}).click();
  await detail.locator('.payment').filter({hasText:'Invoice generated'}).filter({hasText:'ONL-SYNTHETIC'}).waitFor();
  const calls=await p.evaluate(()=>window.__calls);
  assert.deepEqual(calls.filter(c=>c.name==='acceptPaidOnlineOrder'),[{name:'acceptPaidOnlineOrder',data:{orderId:'new-1',staffNote:'Synthetic acceptance note'}}]);
  assert.ok(calls.every(c=>c.name==='acceptPaidOnlineOrder'||(c.name==='manageOnlineOrders'&&c.data.action==='list')));
  console.log(width+'px: compact stages, search, mobile back, stock guard, existing action payload and overflow verified');
  await p.close();
 }
}finally{await browser.close();await vite.close();}
