import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {openCashierShift}=await import('../lib/pos/openCashierShift.js');
initializeApp({projectId:'demo-cashier-shift-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['cashier','cashier','active'],['other','cashier','active'],['owner','owner','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
const control=db.doc('cashierShifts/active-control');const run=(data,uid='cashier')=>openCashierShift.run({data,auth:uid?{uid}:undefined});
const input=(amount=100)=>({openingCash:amount,requestId:randomUUID()});
test('deny invalid/inactive, no shift/control created',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 await assert.rejects(run(input(),'inactive'),{code:'permission-denied'});
 for(const d of [input(-1),input(10000001),input(0.001),{...input(),cashierUid:'owner'}])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await db.collection('cashierShifts').get()).size,0);
});
test('first drawer and simultaneous retry single shift, competing staff denied',async()=>{
 const d=input(100.12),rs=await Promise.all([run(d),run(d)]);assert.equal(rs[0].shiftId,rs[1].shiftId);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const shift=(await db.doc('cashierShifts/'+rs[0].shiftId).get()).data();
 assert.equal(shift.cashierUid,'cashier');assert.equal(shift.openingCash,100.12);assert.equal(shift.handoverConfirmed,false);
 assert.equal((await control.get()).data().activeShiftId,rs[0].shiftId);
 await assert.rejects(run(input(),'other'),{code:'failed-precondition'});
 await assert.rejects(run({...d,openingCash:99}),{code:'already-exists'});
 await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:rs[0].shiftId});
 await db.doc('cashierShifts/'+rs[0].shiftId).update({status:'pending_review',closingCash:150.24});
});
test('handover must be reviewed, exact float, then unique next shift',async()=>{
 await assert.rejects(run(input(150.24),'other'),{code:'failed-precondition'});
 const prev=(await control.get()).data().lastClosedShiftId;await db.doc('cashierShifts/'+prev).update({status:'reviewed'});
 await assert.rejects(run(input(150.25),'other'),{code:'failed-precondition'});
 const d=input(150.24),r=await run(d,'other');
 assert.equal(r.handover,true);assert.equal((await control.get()).data().activeShiftId,r.shiftId);
 const shift=(await db.doc('cashierShifts/'+r.shiftId).get()).data();assert.equal(shift.handoverFromShiftId,prev);assert.equal(shift.handoverConfirmedBy,'other');assert.equal(shift.openingCash,150.24);
 assert.equal((await run(d,'other')).replayed,true);
 assert.equal((await db.collection('sales').get()).size,0);
});
test('malformed legacy control cannot silently reset a drawer',async()=>{
 await control.set({status:'closed',activeShiftId:'',lastClosedShiftId:''});
 await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await control.get()).data().activeShiftId,'');
});

test('versioned rotation preserves pending accounting review, audit mismatches and only exact next drawer',async()=>{
 const prior='rotation-prev',previous=db.doc('cashierShifts/'+prior),closed={status:'pending_review',cashierUid:'cashier',closingCash:100,closedBy:'cashier',closedAt:Timestamp.now(),closingReconciliation:{shiftId:prior,observedCashPaise:10000,observedUpiPaise:0,observedCardPaise:0}};
 await previous.set(closed);await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:prior});
 const v=(openingCash=100,extra={})=>({handoverVersion:1,expectedPreviousShiftId:prior,mismatchReason:'',requestId:randomUUID(),openingCash,...extra});
 await assert.rejects(run(v(100,{expectedPreviousShiftId:'older'}),'other'),{code:'failed-precondition'});
 await assert.rejects(run(v(99),'other'),e=>e.details?.handoverMismatch===true);
 const mismatch=v(99,{mismatchReason:'Counted one rupee less after recount'});
 const miss=await run(mismatch,'other');assert.equal(miss.opened,false);assert.equal(miss.mismatchRecorded,true);
 assert.equal((await run(mismatch,'other')).replayed,true);
 await assert.rejects(run({...mismatch,mismatchReason:'Another different reason'},'other'),{code:'already-exists'});
 const list=await run({action:'list_current_handover_mismatches'},'owner');assert.equal(list.rows.length,1);assert.equal(list.rows[0].reason,mismatch.mismatchReason);assert.equal(list.rows[0].countedCash,99);
 await assert.rejects(run({action:'list_current_handover_mismatches'},'other'),{code:'permission-denied'});
 assert.equal((await control.get()).get('lastClosedShiftId'),prior);assert.equal((await control.get()).get('activeShiftId'),null);assert.deepEqual((await previous.get()).data(),closed);
 const record=(await db.doc('cashierHandoverMismatches/'+miss.mismatchId).get()).data();assert.equal(record.countedCash,99);assert.equal(record.expectedCash,100);assert.equal(record.uid,'other');
 const d=v(),r=await run(d,'owner');assert.equal(r.opened,true);assert.equal(r.handover,true);
 const incoming=(await db.doc('cashierShifts/'+r.shiftId).get()).data();assert.equal(incoming.handoverPriorStatus,'pending_review');assert.equal(incoming.handoverFromShiftId,prior);assert.equal(incoming.openingCash,100);assert.equal(incoming.cashierUid,'owner');
 assert.deepEqual((await previous.get()).data(),closed);assert.equal((await run(d,'owner')).replayed,true);
 await assert.rejects(run(v(),'other'),{code:'failed-precondition'});
 await assert.rejects(run({...d,expectedPreviousShiftId:'older'},'owner'),{code:'already-exists'});
 await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:prior});
 await previous.update({lastManagerEventId:'example-count-correction'});
 await assert.rejects(run(v(),'other'),{code:'failed-precondition'});
 assert.equal((await db.collection('sales').get()).size,0);
});
