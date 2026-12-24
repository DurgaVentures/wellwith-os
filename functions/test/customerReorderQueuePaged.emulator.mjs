import {test,after} from 'node:test';import assert from 'node:assert/strict';import {initializeApp} from 'firebase-admin/app';import {getFirestore,Timestamp} from 'firebase-admin/firestore';import {manageCustomerReorderQueue} from '../lib/customerStore/access.js';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
const db=getFirestore(initializeApp({projectId:'demo-wa-queue'}));after(()=>db.terminate());
const run=(uid,data)=>manageCustomerReorderQueue.run({auth:uid?{uid,token:{}}:undefined,data});
test('existing role queue shows latest WhatsApp request, paginates stable ties, preserves payment states, status transition only',async()=>{
 const roles=['super_admin','owner','manager','dispatch','telecaller','cashier','marketing'];
 await Promise.all(roles.map(role=>db.doc('users/'+role).set({role,status:'active'})));
 await db.doc('users/inactive').set({role:'owner',status:'inactive'});
 const batch=db.batch(),ref=db.collection('customerReorderOrders');
 for(let i=0;i<103;i++){
  batch.set(ref.doc('previous-'+String(i).padStart(3,'0')),{channel:'customer_reorder_store',customerId:'synthetic',customerName:'Synthetic legacy',customerMobile:'9000000001',createdAt:Timestamp.fromMillis(1000+Math.floor(i/2)),status:'pending_review',items:[],total:20});
 }
 batch.set(ref.doc('wa_fixture'),{channel:'customer_reorder_store',source:'whatsapp_staff',paymentPreference:'prepaid',deliveryName:'Synthetic delivery',customerId:'synthetic',customerName:'Synthetic CRM',customerMobile:'9000000002',createdAt:Timestamp.fromMillis(2000),status:'pending_review',items:[{productId:'p',name:'Demo',quantity:1,unitPrice:600,lineTotal:600}],total:600,deliveryAddress:'Demo street',payment:{status:'captured'}});
 batch.set(ref.doc('other-channel'),{channel:'other',createdAt:Timestamp.fromMillis(3000),status:'pending_review',total:999});
 await batch.commit();
 for(const role of [undefined,'inactive','telecaller','cashier','marketing'])await assert.rejects(run(role,{action:'list'}),/Sign in|Only Super Admin/);
 const first=await run('manager',{action:'list'});assert.equal(first.orders.length,100);assert.equal(first.orders[0].id,'wa_fixture');
 assert.equal(first.orders[0].source,'whatsapp_staff');assert.equal(first.orders[0].deliveryName,'Synthetic delivery');assert.equal(first.orders[0].paymentPreference,'prepaid');assert.equal(first.orders[0].paymentStatus,'not_applicable');
 assert.equal(first.orders[1].source,'customer_store');
 const second=await run('manager',{action:'list',cursor:first.nextCursor});assert.equal(second.orders.length,4);assert.equal(second.nextCursor,null);assert.equal(new Set([...first.orders,...second.orders].map(x=>x.id)).size,104);
 assert.ok(![...first.orders,...second.orders].some(x=>x.id==='other-channel'));
 for(const role of ['owner','super_admin','dispatch'])assert.equal((await run(role,{action:'list'})).orders[0].id,'wa_fixture');
 await assert.rejects(run('manager',{action:'list',cursor:'other-channel'}),/Refresh/);
 await assert.rejects(run('manager',{action:'updateStatus',orderId:'wa_fixture',status:'ready_for_fulfilment'}),/Cannot move/);
 const updated=await run('manager',{action:'updateStatus',orderId:'wa_fixture',status:'accepted',staffNote:'Synthetic review'});
 assert.equal(updated.updated,true);assert.equal((await ref.doc('wa_fixture').get()).data().status,'accepted');
 assert.equal((await ref.doc('wa_fixture').get()).data().total,600);
 assert.equal((await ref.doc('wa_fixture').collection('statusHistory').get()).size,1);
 assert.equal((await db.collection('sales').get()).size,0);assert.equal((await db.collection('customerStoreOrders').get()).size,0);
});
