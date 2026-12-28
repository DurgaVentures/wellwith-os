import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveCustomerMaster}=await import('../lib/customers/saveCustomerMaster.js');
initializeApp({projectId:'demo-customer-master-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['marketing','marketing','active'],['accounts','accounts','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const profile={name:'Synthetic',mobile:'0000000001',type:'retail',email:'',gstin:'',billingAddress:'',shippingAddress:'',city:'',state:'Karnataka',stateCode:'29',pincode:'',notes:''};
const input=(extra={})=>({action:'create',requestId:randomUUID(),profile,...extra});
const run=(d,uid='manager')=>saveCustomerMaster.run({data:d,auth:uid?{uid}:undefined});
await db.doc('customers/legacy').set({...profile,mobile:'+91 00000 00002',status:'active'});
test('restricted module create roles, invalid fields and legacy duplicate denied',async()=>{await assert.rejects(run(input(),''),{code:'unauthenticated'});for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});await assert.rejects(run(input({profile:{...profile,status:'active'}})),{code:'invalid-argument'});await assert.rejects(run(input({profile:{...profile,mobile:'0000000002'}})),{code:'already-exists'});});
test('canonical creation by marketing, same request once and duplicate across users denied',async()=>{const d=input(),rr=await Promise.all([run(d,'marketing'),run(d,'marketing')]);assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].customerId,'mobile_0000000001');const v=(await db.doc('customers/'+rr[0].customerId).get()).data();assert.equal(v.acquisitionChannel,'store');assert.equal(v.totalOrders,0);await assert.rejects(run(input(),'accounts'),{code:'already-exists'});});
test('management edit exact prior, preserves purchase and access fields, prevents mobile identity mutation',async()=>{const ref=db.doc('customers/mobile_0000000001');await ref.update({totalOrders:3,lastInvoiceNo:'SYN',storeAccess:'synthetic'});const d={action:'edit',requestId:randomUUID(),customerId:ref.id,before:profile,profile:{...profile,name:'Synthetic edited',notes:'Reviewed'}};await assert.rejects(run(d,'accounts'),{code:'permission-denied'});await assert.rejects(run({...d,profile:{...d.profile,mobile:'0000000003'}}),{code:'failed-precondition'});const rr=await Promise.all([run(d),run(d)]);assert.equal(rr.filter(x=>!x.replayed).length,1);const v=(await ref.get()).data();assert.equal(v.name,'Synthetic edited');assert.equal(v.totalOrders,3);assert.equal(v.lastInvoiceNo,'SYN');assert.equal(v.storeAccess,'synthetic');assert.equal(v.acquisitionChannel,'store');await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});});

test('concurrent distinct requests cannot create same canonical customer',async()=>{
 const d=input({profile:{...profile,mobile:'0000000004'}});
 const results=await Promise.allSettled([run(d,'marketing'),run({...d,requestId:randomUUID()},'accounts')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 assert.equal((await db.collection('customers').where('mobileNormalized','==','0000000004').get()).size,1);
});
test('same-identity profile edit avoids unrelated directory records and refuses normalized duplicate',async()=>{
 const ref=db.doc('customers/mobile_0000000004');const before=profile;const actual={...before,mobile:'0000000004'};
 await db.doc('customers/duplicate-normalized').set({...actual,mobileNormalized:'0000000004',status:'active'});
 await assert.rejects(run({action:'edit',requestId:randomUUID(),customerId:ref.id,before:actual,profile:{...actual,name:'Updated synthetic'}}),{code:'already-exists'});
});


test('POS quick save: active cashier creates one minimal identity; concurrent and formatted retries select it without edits',async()=>{
 const d={action:'posQuickSave',channel:'store',mobile:'+91 90000 00001',name:'POS Synthetic'};
 const results=await Promise.all([run(d,'cashier'),run({...d,mobile:'09000000001',name:'Changed attempt'},'accounts')]);
 assert.equal(results.filter(r=>r.created).length,1);
 assert.deepEqual(results.map(r=>r.customerId),['mobile_9000000001','mobile_9000000001']);
 const ref=db.doc('customers/mobile_9000000001'),before=(await ref.get()).data();
 assert.equal(before.mobileNormalized,'9000000001');assert.equal(before.totalOrders,0);assert.equal(before.acquisitionChannel,'store');assert.equal(before.lastPurchaseChannel,'');
 const again=await run({...d,name:'Different name',channel:'exhibition'},'cashier');
 assert.equal(again.created,false);assert.deepEqual((await ref.get()).data(),before);
 assert.equal((await db.collection('customerMasterAudit').where('customerId','==',ref.id).get()).size,1);
 assert.equal((await db.collection('leads').get()).size,0);assert.equal((await db.collection('sales').get()).size,0);
});
test('POS quick save uses exact legacy active identity and refuses duplicates, conflicts, inactive and unauthorized calls',async()=>{
 const d={action:'posQuickSave',channel:'store',mobile:'9000000002',name:'New name'};
 await db.doc('customers/legacy-pos').set({name:'Legacy name',mobile:'+91 90000 00002',status:'active',totalOrders:5});
 const before=(await db.doc('customers/legacy-pos').get()).data();
 assert.equal((await run(d,'cashier')).customerId,'legacy-pos');assert.deepEqual((await db.doc('customers/legacy-pos').get()).data(),before);
 await db.doc('customers/duplicate-pos').set({name:'Duplicate',mobile:'9000000002',status:'active'});
 await assert.rejects(run(d,'cashier'),{code:'failed-precondition'});
 await db.doc('customers/mobile_9000000003').set({name:'Conflict',mobile:'9000000009',status:'active'});
 await assert.rejects(run({...d,mobile:'9000000003'},'cashier'),{code:'failed-precondition'});
 await db.doc('customers/inactive-pos').set({name:'Inactive',mobile:'9000000004',status:'inactive'});
 await assert.rejects(run({...d,mobile:'9000000004'},'cashier'),{code:'failed-precondition'});
 for(const uid of ['inactive','missing'])await assert.rejects(run({...d,mobile:'9000000005'},uid),{code:'permission-denied'});
 await assert.rejects(run(d,''),{code:'unauthenticated'});
 await assert.rejects(run({...d,profile:{name:'Injected'}},'cashier'),{code:'invalid-argument'});
 await assert.rejects(run({...d,mobile:'abc9000000002'},'cashier'),{code:'invalid-argument'});
 await db.doc('users/telecaller-pos').set({role:'telecaller',status:'active'});
 await assert.rejects(run({...d,mobile:'9000000005',channel:'b2b'},'telecaller-pos'),{code:'permission-denied'});
 assert.equal((await run({...d,mobile:'9000000006',channel:'store'},'telecaller-pos')).created,true);
 assert.equal((await run({...d,mobile:'9000000007',channel:'exhibition'},'telecaller-pos')).created,true);
 assert.equal((await run({...d,mobile:'9000000005',channel:'online'},'telecaller-pos')).created,true);
});
