// Synthetic App Orders visual regression. No Firebase connections or production operations.
import assert from 'node:assert/strict';
import {createServer} from 'vite';
import {svelte} from '@sveltejs/vite-plugin-svelte';
import {chromium} from 'playwright-core';
const base={customerId:'fixture',customerMobile:'9999900000',items:[{productId:'p',sku:'FIX',name:'Fixture product',quantity:2,unitPrice:100,lineTotal:200,gstRate:5}],total:200,deliveryAddress:'Synthetic address, Bengaluru',paymentStatus:'captured',paymentMethod:'upi',orderType:'paid_online_order',staffNote:'',createdAt:'2026-12-25T04:00:00Z'};
const fixtures=[
 {...base,id:'new-1',customerName:'New customer',status:'paid_pending_stock_check',createdAt:'2026-12-25T05:00:00Z'},
 {...base,id:'contact-1',customerName:'Contact customer',status:'contact_customer'},
 {...base,id:'pre-1',customerName:'Prebook customer',status:'accepted',procurementStatus:'pending',invoiceNo:'ONL-FIXTURE-1',procurementShortfalls:[{productId:'p',productName:'Fixture product',sku:'FIX',orderedQuantity:2,allocatedQuantity:1,pendingQuantity:1}]},
 {...base,id:'ready-1',customerName:'Ready customer',status:'ready_to_pack',invoiceNo:'ONL-FIXTURE-2'},
 {...base,id:'delivered-1',customerName:'Delivered customer',status:'delivered',invoiceNo:'ONL-FIXTURE-3',saleId:'sale-delivered-1',trackingNumber:'SYNTHETIC'},
 {...base,id:'cod-1',customerName:'COD customer',status:'cod_pending_stock_check',total:849,paymentStatus:'awaiting_collection',paymentMethod:'cod',orderType:'unpaid_cod_online_order',codCollectionState:'awaiting_collection',codCollectible:849,codReceived:0,createdAt:'2026-12-25T06:00:00Z'},
 {...base,id:'cod-delivered',customerName:'COD delivered',status:'delivered',total:849,paymentStatus:'awaiting_collection',paymentMethod:'cod',orderType:'unpaid_cod_online_order',codCollectionState:'awaiting_collection',codCollectible:849,codReceived:0,invoiceNo:'ONL-COD-2',saleId:'sale-cod-2'},
 {...base,id:'cod-receipt',customerName:'COD verified receipt',status:'delivered',total:849,paymentStatus:'awaiting_collection',paymentMethod:'cod',orderType:'unpaid_cod_online_order',codCollectionState:'verified_receipt',codCollectible:0,codReceived:849,codReceiptNo:'CR-SYNTHETIC',invoiceNo:'ONL-COD-3',saleId:'sale-cod-3'},
 {...base,id:'cod-rto',customerName:'COD returned',status:'returned',total:849,paymentStatus:'awaiting_collection',paymentMethod:'cod',orderType:'unpaid_cod_online_order',codCollectionState:'reversal_review',codCollectible:849,codReceived:0,invoiceNo:'ONL-COD-4',saleId:'sale-cod-4'},
 {...base,id:'unpaid-1',customerName:'Unpaid excluded',status:'paid_pending_stock_check',paymentStatus:'pending'}
];
const vite=await createServer({configFile:false,server:{host:'127.0.0.1',port:5176,strictPort:true},plugins:[{name:'app-orders-isolated',enforce:'pre',transform(source,id){
 if(id.endsWith('/src/main.ts'))return `import {mount} from 'svelte';import Orders from './modules/customerStore/AppOrders.svelte';import './styles/global.css';import './styles/mobile-foundation.css';import './styles/crm-design-system.css';document.getElementById('app').innerHTML='<div class="app-frame"><aside class="sidebar"></aside><main class="main-area"><header class="topbar">WELLWITH OS</header><section class="page-content" id="fixture"></section></main></div>';mount(Orders,{target:document.getElementById('fixture')});`;
 if(id.endsWith('/modules/customerStore/staffOrderPush.ts'))return source.replace("import {httpsCallable} from 'firebase/functions';","const httpsCallable=()=>async(data:any)=>{(window as any).__alertCalls.push(data);if(data.action==='register'&&(window as any).__alertCalls.filter((x:any)=>x.action==='register').length===1)throw Error('Synthetic lost response');return {data:{enabled:data.action==='register'||data.action==='status'}};};").replace("import {getMessaging,getToken,isSupported} from 'firebase/messaging';","const getMessaging=(_:any)=>({}),getToken=async()=> 'synthetic-browser-token-abcdefghijklmnopqrstuvwxyz1234567890',isSupported=async()=>true;").replace("import {app,auth,functions} from '../../services/firebase/client';","const app={},auth={currentUser:{uid:'fixture-owner'}},functions={};");
 if(id.endsWith('/modules/customerStore/AppOrders.svelte'))return source.replace("import { httpsCallable } from 'firebase/functions';","const httpsCallable=(_:unknown,name:string)=>async (data:any)=>{ (window as any).__calls.push({name,data}); if(name==='manageOnlineOrders'&&data.action==='list')return {data:{orders:structuredClone((window as any).__orders)}}; if(name==='acceptPaidOnlineOrder'){const order=(window as any).__orders.find((o:any)=>o.id===data.orderId);order.status='accepted';order.invoiceNo='ONL-SYNTHETIC';return {data:{invoiceNo:'ONL-SYNTHETIC'}};} throw new Error('Unexpected synthetic mutation');};").replace("import { auth, functions } from '../../services/firebase/client';","const functions={},auth={currentUser:{uid:'fixture'}};");
}},svelte()]});
await vite.listen();const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH});

try {
 for(const width of [320,390,768,1280]){
  const p=await browser.newPage({viewport:{width,height:844}});p.setDefaultTimeout(60000);
  await p.addInitScript(orders=>{window.__orders=orders;window.__calls=[];window.__alertCalls=[];window.__alertPermission='denied';Object.defineProperty(Notification,'permission',{configurable:true,get:()=>window.__alertPermission});Object.defineProperty(Notification,'requestPermission',{configurable:true,value:async()=>window.__alertPermission});Object.defineProperty(navigator.serviceWorker,'ready',{value:Promise.resolve({})});},fixtures);
  await p.route('**/*',r=>['127.0.0.1','localhost'].includes(new URL(r.request().url()).hostname)?r.continue():r.abort());
  await p.goto('http://127.0.0.1:5176/',{waitUntil:'domcontentloaded',timeout:90000});
  const list=p.getByRole('region',{name:'App order list'}),detail=p.getByRole('region',{name:'Order details'}),stages=p.getByRole('navigation',{name:'Order stages'});
  const cod=list.locator('[data-order-id="cod-1"]');await cod.waitFor();assert.match(await cod.innerText(),/COD · COLLECT ON DELIVERY/);assert.doesNotMatch(await cod.innerText(),/\bPAID\b/);await cod.click();assert.match(await detail.innerText(),/Collect on delivery/);assert.match(await detail.innerText(),/₹849/);assert.match(await detail.innerText(),/No advance or online payment/);assert.doesNotMatch(await detail.innerText(),/Payment captured/);
  assert.equal(await detail.getByRole('button',{name:'Accept & Generate ONL Invoice'}).count(),1);
  if(width<=1000)await detail.getByRole('button',{name:'Back to orders'}).click();
  await stages.getByRole('button',{name:/Delivered/}).click();await list.locator('[data-order-id="cod-delivered"]').click();assert.match(await detail.innerText(),/Delivery does not mark this paid/);assert.doesNotMatch(await detail.innerText(),/Payment captured/);
  if(width<=1000)await detail.getByRole('button',{name:'Back to orders'}).click();
  await list.locator('[data-order-id="cod-receipt"]').click();assert.match(await detail.innerText(),/COD receipt verified/);assert.match(await detail.innerText(),/CR-SYNTHETIC/);
  if(width<=1000)await detail.getByRole('button',{name:'Back to orders'}).click();
  await stages.getByRole('button',{name:/Returned/}).click();await list.locator('[data-order-id="cod-rto"]').click();assert.match(await detail.innerText(),/Finance review required/);assert.match(await detail.innerText(),/No automatic refund or invoice cancellation/);assert.equal(await detail.getByRole('button',{name:'Accept & Generate ONL Invoice'}).count(),0);
  const body=await p.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,calls:window.__calls}));assert.ok(body.scroll<=body.client+1);assert.ok(body.calls.every(x=>x.name==='manageOnlineOrders'&&x.data.action==='list'));await p.close();
 }
 console.log('COD App Orders: 4 widths and unpaid/verified receipt/RTO state readback passed.');
}finally{await browser.close();await vite.close();}
