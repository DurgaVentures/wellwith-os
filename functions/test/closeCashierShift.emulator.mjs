import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {closeCashierShift}=await import('../lib/pos/closeCashierShift.js');
initializeApp({projectId:'demo-close-drawer-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['cashier','cashier','active'],['other','cashier','active'],['manager','manager','active'],['accounts','accounts','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
const ref=db.doc('cashierShifts/s1'),control=db.doc('cashierShifts/active-control');
const original={cashierUid:'cashier',status:'open',openingCash:100};await ref.set(original);await control.set({status:'open',activeShiftId:'s1',lastClosedShiftId:null});
const run=(data,uid='cashier')=>closeCashierShift.run({data,auth:uid?{uid}:undefined});
const input=(more={})=>({shiftId:'s1',requestId:randomUUID(),closingCash:150.24,reason:'',...more});
test('deny wrong actor, malformed count, missing manager reason without writes',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['other','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({closingCash:-1}),input({shiftId:'active-control'}),input({paidAmount:0})])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run(input(),'manager'),{code:'invalid-argument'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('owner close is atomic and idempotent, no manager event, no payment records',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const closed=(await ref.get()).data();assert.equal(closed.status,'pending_review');assert.equal(closed.closingCash,150.24);assert.equal(closed.openingCash,100);assert.equal(closed.closedBy,'cashier');
 const ctl=(await control.get()).data();assert.equal(ctl.status,'closed');assert.equal(ctl.activeShiftId,null);assert.equal(ctl.lastClosedShiftId,'s1');
 assert.equal((await ref.collection('managerEvents').get()).size,0);
 await assert.rejects(run({...d,closingCash:151}),{code:'already-exists'});
 await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await db.collection('sales').get()).size,0);
});
test('manager override records one matching immutable event, no financial review',async()=>{
 const second=db.doc('cashierShifts/s2');await second.set(original);await control.set({status:'open',activeShiftId:'s2',lastClosedShiftId:'s1'});
 const d=input({shiftId:'s2',reason:'Cashier not available for handover'}),rs=await Promise.all([run(d,'accounts'),run(d,'accounts')]);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const data=(await second.get()).data();assert.equal(data.status,'pending_review');assert.equal(data.closedBy,'accounts');assert.match(data.closingNote,/MANAGER EMERGENCY CLOSE/);
 const event=(await second.collection('managerEvents').get());assert.equal(event.size,1);assert.equal(event.docs[0].id,data.lastManagerEventId);assert.equal(event.docs[0].data().actorUid,'accounts');
 assert.equal(data.reviewedBy,undefined);
});
test('inconsistent drawer control fails closed',async()=>{
 const third=db.doc('cashierShifts/s3');await third.set(original);await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:'s2'});
 await assert.rejects(run(input({shiftId:'s3'})),{code:'failed-precondition'});assert.deepEqual((await third.get()).data(),original);
});
