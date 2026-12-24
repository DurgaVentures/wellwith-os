import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {initializeCashHandoverBaseline}=await import('../lib/books/initializeCashHandoverBaseline.js');
initializeApp({projectId:'demo-handover-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['accounts','accounts','active'],['root','super_admin','active'],['manager','manager','active'],['cashier','cashier','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
const shifts=db.collection('cashierShifts'),control=shifts.doc('active-control'),latest=shifts.doc('latest'),old=shifts.doc('old');
const closed={status:'closed',activeShiftId:null,lastClosedShiftId:null};
const reviewed={status:'reviewed',closingCash:123.45,openingCash:100,openedAt:Timestamp.fromMillis(2000)};
await control.set(closed);await latest.set(reviewed);await old.set({...reviewed,openedAt:Timestamp.fromMillis(1000)});
const input=(more={})=>({shiftId:'latest',requestId:randomUUID(),expectedClosingCash:123.45,...more});
const run=(d,uid='accounts')=>initializeCashHandoverBaseline.run({data:d,auth:uid?{uid}:undefined});
test('deny role, malformed, stale, unreviewed and open cases without changes',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['manager','cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({shiftId:'active-control'}),input({expectedClosingCash:-1}),input({expectedClosingCash:1.001}),input({newCash:123})])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run(input({shiftId:'old'})),{code:'failed-precondition'});
 await assert.rejects(run(input({expectedClosingCash:124})),{code:'failed-precondition'});
 for(const status of ['open','pending_review']){
  await old.update({status});await assert.rejects(run(input()),{code:'failed-precondition'});await old.update({status:'reviewed'});
 }
 await old.update({openedAt:reviewed.openedAt});await assert.rejects(run(input()),{code:'failed-precondition'});await old.update({openedAt:Timestamp.fromMillis(1000)});
 await control.update({status:'open',activeShiftId:'latest'});await assert.rejects(run(input()),{code:'failed-precondition'});await control.set(closed);
 assert.deepEqual((await control.get()).data(),closed);assert.deepEqual((await latest.get()).data(),reviewed);
 assert.equal((await db.collection('cashHandoverBaselineRequests').get()).size,0);
});
test('atomic pointer-only initialization, retry receipt and no overwrite',async()=>{
 const d=input(),results=await Promise.all([run(d),run(d)]);
 assert.equal(results.filter(r=>r.initialized&&!r.replayed).length,1);
 assert.equal(results.filter(r=>r.replayed).length,1);
 assert.equal((await control.get()).data().lastClosedShiftId,'latest');assert.deepEqual((await latest.get()).data(),reviewed);
 assert.equal((await db.collection('cashHandoverBaselineRequests').get()).size,1);
 await assert.rejects(run({...d,expectedClosingCash:124}),{code:'already-exists'});
 assert.equal((await run(input(),'owner')).initialized,false);
 await control.update({lastClosedShiftId:'old'});assert.equal((await run(d)).replayed,true);assert.equal((await control.get()).data().lastClosedShiftId,'old');
 for(const name of ['sales','journalEntries','customerReceipts','expenses'])assert.equal((await db.collection(name).get()).size,0);
});
