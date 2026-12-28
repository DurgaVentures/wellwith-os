import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordCashierPettyCash}=await import('../lib/pos/recordCashierPettyCash.js');
initializeApp({projectId:'demo-petty-cash-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['cashier','cashier','active'],['other','cashier','active'],['owner','owner','active'],['marketing','marketing','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
const control=db.doc('cashierShifts/active-control'),shift=db.doc('cashierShifts/s1');
const drawer={cashierUid:'cashier',status:'open',openingCash:100};await shift.set(drawer);await control.set({status:'open',activeShiftId:'s1'});
const run=(d,uid='cashier')=>recordCashierPettyCash.run({data:d,auth:uid?{uid}:undefined});
const input=(more={})=>({shiftId:'s1',requestId:randomUUID(),amount:12.34,category:'Other',description:'Synthetic purpose',...more});
test('deny unauthorized and malformed or sub-paise requests with no expenses',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['other','owner','marketing','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({amount:0.001}),input({amount:12.345}),input({amount:100001}),input({category:'Unknown'}),input({description:' '}),input({reviewStatus:'approved'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await db.collection('expenses').get()).size,0);
});
test('atomic single paid petty expense, proof awaiting and zero GST',async()=>{
 const d=input(),rs=await Promise.all([run(d),run(d)]);
 assert.equal(rs.filter(x=>!x.replayed).length,1);assert.equal(rs[0].id,rs[1].id);
 const p=(await db.doc('expenses/'+rs[0].id).get()).data();
 assert.equal(p.totalAmount,12.34);assert.equal(p.taxableAmount,12.34);assert.equal(p.gstAmount,0);assert.equal(p.paymentMode,'Cash');assert.equal(p.status,'paid');assert.equal(p.reviewStatus,'awaiting_document');assert.equal(p.cashierShiftId,'s1');assert.equal(p.createdBy,'cashier');assert.match(p.expenseNo,/^PC-\d{8}-[A-F0-9]{6}$/);
 assert.deepEqual((await shift.get()).data(),drawer);
 await assert.rejects(run({...d,amount:13}),{code:'already-exists'});
 await control.set({status:'closed',activeShiftId:null,lastClosedShiftId:'s1'});await shift.update({status:'pending_review'});
 await db.doc('expenses/'+rs[0].id).update({totalAmount:20,description:'Synthetic corrected expense'});
 assert.equal((await run(d)).replayed,true);assert.equal((await db.doc('expenses/'+rs[0].id).get()).data().totalAmount,20);
 await assert.rejects(run(input()),{code:'failed-precondition'});
 assert.equal((await db.collection('expenses').get()).size,1);
});
test('active rotating nonfinance staff may record only on their own open shift; finance owner can',async()=>{
 await shift.set({...drawer,cashierUid:'marketing'});await control.set({status:'open',activeShiftId:'s1'});
 const m=await run(input({category:'Fuel'}),'marketing');assert.equal(m.recorded,true);assert.equal((await db.doc('expenses/'+m.id).get()).data().createdBy,'marketing');await assert.rejects(run(input(),'cashier'),{code:'permission-denied'});
 await shift.set({...drawer,cashierUid:'owner'});const r=await run(input(),'owner');assert.equal(r.recorded,true);assert.equal((await db.doc('expenses/'+r.id).get()).data().createdBy,'owner');
});
