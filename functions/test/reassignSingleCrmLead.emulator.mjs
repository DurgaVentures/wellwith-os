import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {reassignSingleCrmLead}=await import('../lib/crm/reassignSingleCrmLead.js');
initializeApp({projectId:'demo-crm-assignment-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['marketing','marketing','active'],['a','telecaller','active'],['b','telecaller','active'],['c','telecaller','inactive'],['cashier','cashier','active']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
const lead={createdAt:Timestamp.fromMillis(1000),createdBy:'manager',name:'Synthetic lead',mobile:'0000000001',stage:'new',estimatedValue:0,assignedToUid:'a',assignedTo:'Synthetic a'};
for(const id of ['one','two','three'])await db.doc('leads/'+id).set(lead);
const t=id=>({id,previousUid:'a',previousName:'Synthetic a'});
const data=(extra={})=>({requestId:randomUUID(),mode:'single',assigneeUid:'b',reason:'Synthetic approved reassignment',targets:[t('one')],...extra});
const call=(d,uid='manager')=>reassignSingleCrmLead.run({data:d,auth:uid?{uid}:undefined});
test('role, inactive target, stale snapshot and invalid reason fail without partial update',async()=>{
 await assert.rejects(call(data(),''),{code:'unauthenticated'});
 await assert.rejects(call(data(),'a'),{code:'permission-denied'});
 await assert.rejects(call(data(),'cashier'),{code:'permission-denied'});
 await assert.rejects(call(data({assigneeUid:'c'})),{code:'failed-precondition'});
 await assert.rejects(call(data({targets:[{...t('one'),previousName:'Wrong'}]})),{code:'failed-precondition'});
 await assert.rejects(call(data({mode:'bulk',targets:[t('one'),t('two')]})),{code:'invalid-argument'});
 await assert.rejects(call(data({reason:'x'})),{code:'invalid-argument'});
 assert.deepEqual((await db.doc('leads/one').get()).data(),lead);
 assert.equal((await db.doc('leads/one').collection('assignmentHistory').get()).size,0);
});
test('single exact replay creates one canonical history and leaves unrelated leads unchanged',async()=>{
 const d=data(); const results=await Promise.all([call(d,'marketing'),call(d,'marketing')]);assert.equal(results.filter(r=>!r.replayed).length,1);
 for(const id of ['one']){
 const snap=(await db.doc('leads/'+id).get()).data(), history=await db.doc('leads/'+id).collection('assignmentHistory').get();
 assert.equal(history.size,1);assert.equal(snap.assignedToUid,'b');assert.equal(snap.assignedTo,'Synthetic b');assert.equal(snap.lastAssignmentHistoryId,history.docs[0].id);
 assert.equal(history.docs[0].data().previousAssignedToUid,'a');assert.equal(history.docs[0].data().newAssignedToUid,'b');assert.equal(snap.estimatedValue,0);assert.equal(snap.stage,'new');
 }
 assert.deepEqual((await db.doc('leads/two').get()).data(),lead);
 await assert.rejects(call({...d,reason:'Different reason'},'marketing'),{code:'already-exists'});
});
test('single assignment preserves converted stage and rejects stale other requests',async()=>{
 await db.doc('leads/three').update({stage:'converted',estimatedValue:100});
 const d=data({mode:'single',targets:[t('three')]});await call(d);
 const updated=(await db.doc('leads/three').get()).data();assert.equal(updated.stage,'converted');assert.equal(updated.estimatedValue,100);
 await assert.rejects(call({...d,requestId:randomUUID()}),{code:'failed-precondition'});
});
