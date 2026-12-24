import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {saveHeldPosBill}=await import('../lib/pos/saveHeldPosBill.js');
initializeApp({projectId:'demo-pos-held-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['cashier','cashier','active'],['caller','telecaller','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
await db.doc('products/p1').set({status:'active',piecesPerPack:6,retailPrice:100});
await db.doc('products/p2').set({status:'inactive',piecesPerPack:0});
await db.doc('inventoryBatches/b').set({productId:'p1',remainingQty:4});
const line={productId:'p1',qty:2,masterPrice:100,unitPrice:90,isFree:false,saleUnit:'pack'};
const bill={channel:'store',customerName:'Synthetic draft',customerMobile:'',customerId:'',walkInSale:false,shippingAddress:'',shippingCity:'',shippingState:'',shippingPincode:'',shippingPostOffice:'',cart:[line]};
const input=(extra={})=>({requestId:randomUUID(),bill:{...bill,...extra}});
const run=(d,uid='cashier')=>saveHeldPosBill.run({data:d,auth:uid?{uid}:undefined});
test('role/channel, invalid cart and inactive product denied without writing held bills',async()=>{
 const d=input();await assert.rejects(run(d,''),{code:'unauthenticated'});await assert.rejects(run(d,'inactive'),{code:'permission-denied'});await assert.rejects(run(d,'caller'),{code:'permission-denied'});
 await assert.rejects(run(input({cart:[{...line,qty:-1}]})),{code:'invalid-argument'});
 await assert.rejects(run(input({cart:[{...line,productId:'p2'}]})),{code:'failed-precondition'});
 await assert.rejects(run(input({cart:[line,line]})),{code:'invalid-argument'});
 assert.equal((await db.collection('posHeldBills').get()).size,0);
});
test('exact replay stores one draft snapshot, no stock invoice sequence sale or customer mutations',async()=>{
 const d=input(),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);assert.equal(r[0].heldBillId,r[1].heldBillId);
 const held=(await db.doc('posHeldBills/'+r[0].heldBillId).get()).data();assert.equal(held.createdBy,'cashier');assert.equal(held.createdByName,'Synthetic cashier');assert.deepEqual(held.cart,[line]);
 assert.equal((await db.collection('posHeldBills').get()).size,1);
 for(const collection of ['sales','customers','invoiceSequences','inventoryMovements'])assert.equal((await db.collection(collection).get()).size,0);
 assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,4);
 await assert.rejects(run({...d,bill:{...d.bill,shippingAddress:'Changed'}}),{code:'already-exists'});
});
test('piece and free draft lines preserved without reserving stock, incomplete shipping allowed',async()=>{
 const d=input({channel:'online',cart:[{...line,saleUnit:'piece',qty:99,unitPrice:0,isFree:true}]});const r=await run(d,'caller');
 const held=(await db.doc('posHeldBills/'+r.heldBillId).get()).data();assert.equal(held.cart[0].qty,99);assert.equal(held.cart[0].isFree,true);assert.equal(held.shippingAddress,'');
 assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,4);
});

test('replay after another staff resumes or discards a synthetic draft cannot recreate it',async()=>{
 const d=input(),r=await run(d);
 assert.equal(r.available,true);
 await db.doc('posHeldBills/'+r.heldBillId).delete();
 const retry=await run(d);assert.equal(retry.heldBillId,r.heldBillId);assert.equal(retry.replayed,true);assert.equal(retry.available,false);
 assert.equal((await db.doc('posHeldBills/'+r.heldBillId).get()).exists,false);
});
