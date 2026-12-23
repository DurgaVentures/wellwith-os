import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveExhibitionDailyTarget}=await import('../lib/exhibition/saveExhibitionDailyTarget.js');
initializeApp({projectId:'demo-exhibition-target-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['marketing','marketing','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status});
const ref=db.doc('exhibitionEvents/e1'),closed=db.doc('exhibitionEvents/e2');
const event={eventName:'Synthetic exhibition',status:'active',dailySalesTarget:100,stockReconciliation:{marker:'preserve'}};
await ref.set(event);await closed.set({...event,status:'closed'});
const input={eventId:'e1',target:25000};
const run=(data,uid='manager')=>saveExhibitionDailyTarget.run({data,auth:uid?{uid}:undefined});
test('unauthenticated, unauthorized and inactive profiles denied',async()=>{
 await assert.rejects(run(input,''),{code:'unauthenticated'});
 for(const uid of ['cashier','marketing','inactive','missing'])await assert.rejects(run(input,uid),{code:'permission-denied'});
 assert.deepEqual((await ref.get()).data(),event);
});
test('validate target, path, no closed, POS synthetic or stock changes',async()=>{
 for(const d of [{...input,target:-1},{...input,target:100000001},{...input,target:'9'},{...input,eventId:'a/b'},{...input,eventId:'__pos_active_exhibition__'},{...input,stockReconciliation:{}}])await assert.rejects(run(d),{code:'invalid-argument'});
 await assert.rejects(run({...input,eventId:'e2'}),{code:'failed-precondition'});
 await assert.rejects(run({...input,eventId:'absent'}),{code:'not-found'});
 assert.deepEqual((await ref.get()).data(),event);
 assert.equal((await closed.get()).data().dailySalesTarget,100);
});
test('management roles may set target; no event/stock/revenue change',async()=>{
 for(const uid of ['admin','owner','manager']){
  const result=await run(input,uid);assert.equal(result.saved,true);
  const d=(await ref.get()).data();assert.equal(d.dailySalesTarget,25000);assert.equal(d.updatedBy,uid);assert.equal(d.eventName,event.eventName);assert.equal(d.status,'active');assert.deepEqual(d.stockReconciliation,event.stockReconciliation);assert.equal(typeof d.updatedAt.toMillis(),'number');
 }
 await run({...input,target:0});assert.equal((await ref.get()).data().dailySalesTarget,0);
});
test('deployment includes saveExhibitionDailyTarget',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:saveExhibitionDailyTarget(?:,|\s)/);
});
