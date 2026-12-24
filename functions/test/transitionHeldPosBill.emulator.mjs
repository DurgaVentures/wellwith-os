import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {transitionHeldPosBill}=await import('../lib/pos/transitionHeldPosBill.js');
initializeApp({projectId:'demo-pos-held-transition-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['cashier','cashier','active'],['other','cashier','active'],['caller','telecaller','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('products/p').set({status:'active',piecesPerPack:6});
await db.doc('inventoryBatches/b').set({remainingQty:4});
const stamp=Timestamp.fromMillis(10000),bill={status:'held',channel:'store',customerName:'Synthetic',customerMobile:'',createdAt:stamp,updatedAt:stamp,createdBy:'other',cart:[{productId:'p',qty:1,masterPrice:100,unitPrice:90,saleUnit:'pack'}]};
for(const id of ['resume','discard','race','stale'])await db.doc('posHeldBills/'+id).set(bill);
const input=(heldBillId,action='resume',extra={})=>({requestId:randomUUID(),heldBillId,action,expectedVersion:{seconds:stamp.seconds,nanoseconds:stamp.nanoseconds},...extra});
const run=(d,uid='cashier')=>transitionHeldPosBill.run({data:d,auth:uid?{uid}:undefined});
test('role/channel and stale snapshot denied without archival',async()=>{
 const d=input('stale');await assert.rejects(run(d,''),{code:'unauthenticated'});await assert.rejects(run(d,'inactive'),{code:'permission-denied'});await assert.rejects(run(d,'caller'),{code:'permission-denied'});
 await assert.rejects(run({...d,expectedVersion:{seconds:0,nanoseconds:0}}),{code:'failed-precondition'});
 assert.deepEqual((await db.doc('posHeldBills/stale').get()).data(),bill);
});
test('resume exact retry and discard archive original records, no stock or invoice side effects',async()=>{
 const d=input('resume'),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);
 const resumed=(await db.doc('posHeldBills/resume').get()).data();assert.equal(resumed.status,'resumed');assert.equal(resumed.transitionedBy,'cashier');assert.deepEqual(resumed.cart,bill.cart);assert.equal(resumed.createdBy,'other');
 await assert.rejects(run({...d,action:'discard'}),{code:'already-exists'});
 const discard=await run(input('discard','discard'),'other');assert.equal(discard.status,'discarded');assert.deepEqual((await db.doc('posHeldBills/discard').get()).data().cart,bill.cart);
 assert.equal((await db.collection('sales').get()).size,0);assert.equal((await db.collection('invoiceSequences').get()).size,0);assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,4);
});
test('competing staff transition cannot resume or discard twice',async()=>{
 const results=await Promise.allSettled([run(input('race'),'cashier'),run(input('race','discard'),'other')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected').length,1);
 assert.equal((await db.doc('posHeldBills/race').get()).exists,true);
});
