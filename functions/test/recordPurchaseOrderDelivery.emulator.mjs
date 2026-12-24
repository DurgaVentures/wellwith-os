import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordPurchaseOrderDelivery}=await import('../lib/purchases/recordPurchaseOrderDelivery.js');
initializeApp({projectId:'demo-po-delivery-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['inventory','inventory_manager'],['owner','owner'],['accounts','accounts']])await db.doc('users/'+uid).set({role,status:'active'});
const order=db.doc('purchaseOrders/o1'),item=(id,q)=>({productId:id,productName:'Synthetic '+id,quantity:q,unitCost:10,gstRate:5}),stamp=new Timestamp(100,200000);
await order.set({poNo:'PO-12345678',status:'issued',supplierId:'s1',supplierName:'Synthetic supplier',orderDate:'2026-12-23',items:[item('p1',5),item('p2',3)],receivedQty:0,updatedAt:stamp,revisionCount:0});
const version=p=>({updatedSeconds:p.updatedAt.seconds,updatedNanos:p.updatedAt.nanoseconds,revisionCount:p.revisionCount??0});
const input=(extra={})=>({requestId:randomUUID(),orderId:'o1',version:{updatedSeconds:100,updatedNanos:200000,revisionCount:0},receivedDate:'2026-12-24',quantities:[2,1],note:'Synthetic delivery',...extra});
const run=(d,uid='inventory')=>recordPurchaseOrderDelivery.run({data:d,auth:uid?{uid}:undefined});
test('invalid role, date, quantity and stale version cannot create delivery',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});await assert.rejects(run(input(),'accounts'),{code:'permission-denied'});
 for(const d of [input({quantities:[0,0]}),input({quantities:[1.2,0]}),input({quantities:[-1,1]})])await assert.rejects(run(d),{code:'invalid-argument'});
 for(const d of [input({quantities:[6,1]}),input({receivedDate:'2026-12-22'}),input({version:{...input().version,updatedNanos:300000}})])await assert.rejects(run(d),{code:'failed-precondition'});
 assert.equal((await db.collection('purchaseOrderReceipts').get()).size,0);
});
test('concurrent retry applies both lines exactly once and subsequent delivery completes PO',async()=>{
 const d=input(),rr=await Promise.all([run(d),run(d)]);
 assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].receiptNo,rr[1].receiptNo);
 const p=(await order.get()).data();assert.equal(p.status,'partially_received');assert.equal(p.receivedQty,3);
 assert.equal((await db.doc('purchaseOrderLineProgress/o1_0').get()).data().receivedQty,2);
 assert.equal((await db.doc('purchaseOrderLineProgress/o1_1').get()).data().receivedQty,1);
 await assert.rejects(run({...d,quantities:[3,1]}),{code:'already-exists'});
 await assert.rejects(run(input()),{code:'failed-precondition'});
 const r=await run(input({version:version(p),quantities:[3,2]}),'owner');assert.equal(r.status,'received');assert.equal((await order.get()).data().receivedQty,8);assert.equal((await db.collection('purchaseOrderReceipts').get()).size,2);
 assert.equal((await db.collection('inventoryMovements').get()).size,0);assert.equal((await db.collection('purchaseInvoices').get()).size,0);
});
test('aggregate or product progress inconsistency fails closed without creating receipt',async()=>{
 const other=db.doc('purchaseOrders/o2');await other.set({poNo:'PO-87654321',status:'partially_received',supplierId:'s1',orderDate:'2026-12-23',items:[item('p1',5),item('p2',3)],receivedQty:1,updatedAt:stamp,revisionCount:0});
 await db.doc('purchaseOrderLineProgress/o2_0').set({purchaseOrderId:'o2',lineIndex:0,productId:'wrong',orderedQty:5,receivedQty:1});
 await assert.rejects(run(input({orderId:'o2'})),{code:'failed-precondition'});assert.equal((await other.get()).data().receivedQty,1);
});
