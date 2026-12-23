import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveCrmDailyTarget}=await import('../lib/crm/saveCrmDailyTarget.js');
initializeApp({projectId:'demo-crm-target-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['marketing','marketing','active'],['telecaller','telecaller','active'],['inactive','manager','inactive'],['hr','hr','active']])await db.doc('users/'+uid).set({role,status});
const data={staffUid:'telecaller',calls:40,positive:10,followUps:5,onlineOrders:2};
const run=(input,uid='manager')=>saveCrmDailyTarget.run({data:input,auth:uid?{uid}:undefined});
const target=db.doc('crmDailyTargets/telecaller');
test('reject unauthorized and inactive callers, never write',async()=>{
 await assert.rejects(run(data,''),{code:'unauthenticated'});
 for(const uid of ['telecaller','inactive','hr','missing'])await assert.rejects(run(data,uid),{code:'permission-denied'});
 assert.equal((await target.get()).exists,false);
});
test('reject invalid number, malformed ID and audit spoofing',async()=>{
 for(const input of [{...data,calls:0},{...data,positive:10001},{...data,followUps:0.5},{...data,onlineOrders:'2'},{...data,staffUid:'a/b'},{...data,updatedBy:'admin'}])await assert.rejects(run(input),{code:'invalid-argument'});
 assert.equal((await target.get()).exists,false);
});
test('all existing management roles can save; audit identity from auth',async()=>{
 for(const uid of ['admin','owner','manager','marketing']){
  assert.deepEqual(await run(data,uid),{saved:true});
  const record=(await target.get()).data();
  assert.equal(record.updatedBy,uid);
  assert.equal(record.calls,40); assert.equal(typeof record.updatedAt.toMillis(),'number');
 }
 await run({...data,calls:99});
 assert.equal((await target.get()).data().calls,99);
});
test('no removal of unexpected legacy data',async()=>{
 await target.set({unexpected:'preserve'},{merge:true});
 await assert.rejects(run(data),{code:'failed-precondition'});
 assert.equal((await target.get()).data().unexpected,'preserve');
 assert.equal((await target.get()).data().calls,99);
});
test('deployment includes saveCrmDailyTarget',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:saveCrmDailyTarget(?:,|\s)/);
});
