import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {staffPaidOrderNotice,manageStaffOrderPushRegistration,dispatchStaffPaidOrder} from '../lib/customerStore/staffOrderPush.js';
assert.equal(process.env.GCLOUD_PROJECT,'demo-staff-order-alert');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
initializeApp({projectId:'demo-staff-order-alert'});const db=getFirestore();
const before={customerId:'fixture-customer',status:'payment_pending',payment:{provider:'razorpay',status:'created',orderId:'r-order'}},after={...before,status:'paid_pending_stock_check',payment:{...before.payment,status:'captured',paymentId:'r-payment'}};
const n=staffPaidOrderNotice('fixture-order',before,after);assert.ok(n);for(const [a,b] of [[after,after],[before,{...after,status:'accepted'}],[before,{...after,customerId:'different'}],[before,{...after,payment:{...after.payment,status:'failed'}}]])assert.equal(staffPaidOrderNotice('fixture-order',a,b),null);
const devices=[];
for(const role of ['super_admin','owner','manager','dispatch','inventory_manager','cashier','accounts','hr','marketing','telecaller','inactive']){
 const active=role!=='inactive',uid='user-'+role;await db.doc('users/'+uid).set({status:active?'active':'inactive',role:active?role:'owner'});
 const d={action:'register',token:'synthetic-token-'+role.repeat(20),bindingId:randomUUID()};
 if(['super_admin','owner','manager','dispatch'].includes(role)){assert.deepEqual(await manageStaffOrderPushRegistration(db,uid,d),{enabled:true});devices.push({uid,...d});}
 else await assert.rejects(manageStaffOrderPushRegistration(db,uid,d),e=>e.code==='permission-denied');
}
for(const d of devices){const {uid,...data}=d;assert.deepEqual(await manageStaffOrderPushRegistration(db,uid,data),{enabled:true});assert.deepEqual(await manageStaffOrderPushRegistration(db,uid,{...data,action:'status'}),{enabled:true});assert.deepEqual(await manageStaffOrderPushRegistration(db,uid,{...data,action:'status',bindingId:randomUUID()}),{enabled:false});}
await db.doc('customerStoreOrders/fixture-order').set(after);
let calls=0,messages=[];
const send=async m=>{calls++;messages=m;return {successCount:m.length,failureCount:0,responses:m.map(()=>({success:true}))};};
const concurrent=await Promise.all([dispatchStaffPaidOrder(db,n,send),dispatchStaffPaidOrder(db,n,send)]);assert.equal(calls,1);assert.equal(concurrent.reduce((a,b)=>a+b.sent,0),4);
const firstAlert=messages[0].data.alertId;assert.ok(messages.every(m=>Object.keys(m.data).sort().join(',')==='alertId,bindingId,body,title,type'&&/^[a-f0-9]{64}$/.test(m.data.alertId)&&m.data.type==='staff_online_order_paid'&&!JSON.stringify(m.data).includes('fixture-customer')&&!JSON.stringify(m.data).includes('fixture-order')));
const {uid,token,bindingId}=devices[0];await manageStaffOrderPushRegistration(db,uid,{action:'unregister',token,bindingId});
await db.doc('users/'+devices[1].uid).update({status:'inactive'});
const n2={...n,orderId:'new-order'};await db.doc('customerStoreOrders/new-order').set(after);
assert.equal((await dispatchStaffPaidOrder(db,n2,send)).sent,2);assert.ok(messages.every(m=>m.data.alertId!==firstAlert));
const n3={...n,orderId:'uncertain-order'};await db.doc('customerStoreOrders/uncertain-order').set(after);let uncertain=0;const fail=async()=>{uncertain++;throw Error('Synthetic timeout');};await dispatchStaffPaidOrder(db,n3,fail);await dispatchStaffPaidOrder(db,n3,fail);assert.equal(uncertain,1);
const receipt=(await db.collection('staffOrderPushReceipts').where('orderId','==','uncertain-order').get()).docs[0].data();assert.equal(receipt.state,'uncertain');
const n4={...n,orderId:'stale-order'};await db.doc('customerStoreOrders/stale-order').set({...after,status:'cancelled'});assert.equal((await dispatchStaffPaidOrder(db,n4,send)).sent,0);
assert.equal((await db.collection('sales').get()).size,0);assert.equal((await db.collection('inventoryMovements').get()).size,0);
console.log('PASS staff paid order synthetic: role scope, opt-in, replay, privacy, stale/cancelled, uncertain provider, no billing/stock writes');
await db.terminate();
