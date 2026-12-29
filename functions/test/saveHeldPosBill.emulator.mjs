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

const discardReview=id=>({action:'reviewDiscard',heldBillId:id});
const discard=(review,requestId=randomUUID())=>({action:'discard',...review,requestId});
const roleNames=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
async function assertUnposted(){
 for(const name of ['sales','invoiceSequences','inventoryMovements','customers','customerReceipts','posStockBatches','offlinePosQueue','paymentReceipts','journalEntries','salesEditHistory'])assert.equal((await db.collection(name).get()).size,0,name);
 assert.equal((await db.doc('inventoryBatches/b').get()).data().remainingQty,4);
}
test('discard review preserves the existing shared active-staff scope, including other operators, and writes nothing',async()=>{
 const d=input(),saved=await run(d),id=saved.heldBillId,ref=db.doc('posHeldBills/'+id),before=await ref.get();
 for(const role of roleNames){const uid='discard-role-'+role;await db.doc('users/'+uid).set({role,status:'active'});const r=await run(discardReview(id),uid);assert.deepEqual(Object.keys(r).sort(),['heldBillId','version']);assert.equal(r.heldBillId,id);assert.match(r.version,/^[a-f0-9]{64}$/);}
 await db.doc('users/unknown').set({role:'customer',status:'active'});await assert.rejects(run(discardReview(id),'unknown'),{code:'permission-denied'});await assert.rejects(run(discardReview(id),'inactive'),{code:'permission-denied'});await assert.rejects(run(discardReview(id),''),{code:'unauthenticated'});
 assert.ok(before.updateTime.isEqual((await ref.get()).updateTime));assert.equal((await db.collection('posHeldBillDiscardRequests').get()).size,0);await assertUnposted();
});
test('discard uses exact version and active role, rejects malformed or non-draft records and old review',async()=>{
 const saved=await run(input()),id=saved.heldBillId,ref=db.doc('posHeldBills/'+id),review=await run(discardReview(id));
 await assert.rejects(run({...discardReview(id),action:'resume'}),{code:'invalid-argument'});
 await assert.rejects(run({...discard(review),unexpected:true}),{code:'invalid-argument'});
 await assert.rejects(run({...discard(review),version:'bad'}),{code:'invalid-argument'});
 await assert.rejects(run({...discard(review),requestId:'bad'}),{code:'invalid-argument'});
 await db.doc('users/revoked').set({role:'cashier',status:'active'});const rr=await run(discardReview(id),'revoked');await db.doc('users/revoked').update({status:'inactive'});await assert.rejects(run(discard(rr),'revoked'),{code:'permission-denied'});
 await ref.update({customerName:'Synthetic amended draft'});await assert.rejects(run(discard(review)),{code:'failed-precondition'});assert.ok((await ref.get()).exists);
 const current=(await ref.get()).data();await ref.update({status:'completed'});await assert.rejects(run(discardReview(id)),{code:'failed-precondition'});
 await ref.set({...current,invoiceNo:'SYN-POSTED'});await assert.rejects(run(discardReview(id)),{code:'failed-precondition'});
 await ref.set({...current,cart:[{...line,stockMovementId:'posted'}]});await assert.rejects(run(discardReview(id)),{code:'failed-precondition'});
 await ref.set(current);const r=await run(discardReview(id));assert.match(r.version,/^[a-f0-9]{64}$/);await assert.rejects(run(discardReview('absent')),{code:'not-found'});
 assert.equal((await db.collection('posHeldBillDiscardRequests').get()).size,0);await assertUnposted();
});
test('one winner across operators; exact caller replay persists metadata only; no draft recreated by save retry',async()=>{
 const d=input(),saved=await run(d),id=saved.heldBillId,ref=db.doc('posHeldBills/'+id),raw=(await ref.get()).data(),review=await run(discardReview(id)),a=discard(review),b=discard(review);
 const result=await Promise.allSettled([run(a,'cashier'),run(b,'caller')]);assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal(result.filter(r=>r.status==='rejected'&&r.reason.code==='not-found').length,1);
 const winner=result[0].status==='fulfilled'?'cashier':'caller',request=winner==='cashier'?a:b,loser=winner==='cashier'?'caller':'cashier';
 assert.deepEqual(await run(request,winner),{heldBillId:id,discarded:true,replayed:true});
 await assert.rejects(run(request,loser),{code:'not-found'});
 await assert.rejects(run({...request,version:'a'.repeat(64)},winner),{code:'already-exists'});
 assert.equal((await ref.get()).exists,false);const receipts=await db.collection('posHeldBillDiscardRequests').get();assert.equal(receipts.size,1);assert.deepEqual(Object.keys(receipts.docs[0].data()).sort(),['action','createdAt','digest','heldBillId','uid','version']);
 assert.equal((await run(d)).available,false);
 // A recreated ID cannot be deleted by replay of the old successful request.
 await ref.set(raw);await run(request,winner);assert.equal((await ref.get()).exists,true);await assert.rejects(run(discard(review),winner),{code:'failed-precondition'});await assertUnposted();
});
test('same request concurrently is replay-safe and legacy deletion wins before a new discard',async()=>{
 const d=input(),saved=await run(d),review=await run(discardReview(saved.heldBillId)),request=discard(review);
 const result=await Promise.all([run(request),run(request)]);assert.equal(result.filter(r=>!r.replayed).length,1);assert.equal((await db.doc('posHeldBills/'+saved.heldBillId).get()).exists,false);
 const old=await run(input()),r=await run(discardReview(old.heldBillId));await db.doc('posHeldBills/'+old.heldBillId).delete();await assert.rejects(run(discard(r)),{code:'not-found'});await assertUnposted();
});
