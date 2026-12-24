import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageCashierReview}=await import('../lib/books/manageCashierReview.js');
initializeApp({projectId:'demo-cash-review-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['manager','manager','active'],['owner','owner','active'],['cashier','cashier','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
const control=db.doc('cashierShifts/active-control'),shift=db.doc('cashierShifts/shift1');
await shift.set({cashierUid:'cashier',cashierName:'Synthetic cashier',status:'open',openingCash:100,openedAtClient:'2026-12-23T09:00:00Z'});
await control.set({status:'open',activeShiftId:'shift1',lastClosedShiftId:null});
const run=(data,uid='manager')=>manageCashierReview.run({data,auth:uid?{uid}:undefined});
const input=(extra={})=>({requestId:randomUUID(),action:'emergency_close',shiftId:'shift1',amount:75,reason:'Synthetic emergency closure',...extra});
test('manager-only actions and invalid input denied; drawer unchanged',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({reason:'short'}),input({amount:1.001}),input({amount:-1}),input({shiftId:'active-control'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await shift.get()).data().status,'open');
});
test('emergency close applies once; immutable manager event and drawer control',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);
 assert.equal(rs.filter(x=>!x.replayed).length,1);let s=(await shift.get()).data(),c=(await control.get()).data();assert.equal(s.closingCash,75);assert.equal(s.status,'pending_review');assert.equal(c.status,'closed');assert.equal(c.activeShiftId,null);assert.equal(c.lastClosedShiftId,'shift1');
 let events=await shift.collection('managerEvents').get();assert.equal(events.size,1);assert.equal(events.docs[0].data().physicalCash,75);
 await assert.rejects(run({...d,amount:70}),{code:'already-exists'});
});
test('correction requires exact previous count; concurrent retry applies once',async()=>{
 const d=input({action:'cash_count_correction',previousAmount:75,amount:80,reason:'Synthetic count correction'});
 await assert.rejects(run({...d,previousAmount:74}),{code:'failed-precondition'});
 const rs=await Promise.all([run(d,'accounts'),run(d,'accounts')]);assert.equal(rs.filter(x=>!x.replayed).length,1);
 const s=(await shift.get()).data();assert.equal(s.closingCash,80);assert.equal(s.managerCorrectionOldCash,75);assert.equal(s.managerCorrectionNewCash,80);assert.equal((await shift.collection('managerEvents').get()).size,2);
});
test('baseline only latest reconciled shift, no open/pending shifts and no overwrite',async()=>{
 const d={action:'initialize_baseline',shiftId:'shift1',requestId:randomUUID()};
 await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:null});
 await assert.rejects(run(d,'owner'),{code:'failed-precondition'});
 await shift.update({status:'reviewed'});
 await db.doc('cashierShifts/shift2').set({status:'reviewed',openedAtClient:'2026-12-23T10:00:00Z',closingCash:90});
 await assert.rejects(run(d,'owner'),{code:'failed-precondition'});
 const next={...d,shiftId:'shift2'};assert.equal((await run(next,'owner')).saved,true);assert.equal((await control.get()).data().lastClosedShiftId,'shift2');assert.equal((await run(next,'owner')).replayed,true);
 await assert.rejects(run({...next,requestId:randomUUID()},'owner'),{code:'failed-precondition'});
});
