import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveDefaultLeadAssignment}=await import('../lib/crm/saveDefaultLeadAssignment.js');
initializeApp({projectId:'demo-crm-default-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['caller','telecaller','active'],['marketing','marketing','active'],['inactive','telecaller','inactive']])await db.doc('users/'+uid).set({role,status,displayName:uid==='caller'?'Synthetic telecaller':uid});
const ref=db.doc('businessSettings/crmAssignment');const lead=db.doc('leads/l1');await lead.set({assignedToUid:'another',name:'Synthetic lead'});
const run=(data,uid='manager')=>saveDefaultLeadAssignment.run({data,auth:uid?{uid}:undefined});
test('unsupported roles including marketing denied and malformed input rejected',async()=>{
 await assert.rejects(run({staffUid:'caller'},''),{code:'unauthenticated'});
 for(const uid of ['marketing','caller','inactive','missing'])await assert.rejects(run({staffUid:'caller'},uid),{code:'permission-denied'});
 for(const d of [{staffUid:'x/y'},{staffUid:'caller',defaultAssigneeName:'fake'}])await assert.rejects(run(d),{code:'invalid-argument'});
 for(const staffUid of ['inactive','manager','missing'])await assert.rejects(run({staffUid}),{code:'failed-precondition'});
 assert.equal((await ref.get()).exists,false);
});
test('existing allowed roles configure future default; no existing lead ownership change',async()=>{
 for(const uid of ['admin','owner','manager']){
  const r=await run({staffUid:'caller'},uid);assert.equal(r.enabled,true);assert.equal(r.defaultAssigneeName,'Synthetic telecaller');
  const doc=(await ref.get()).data();assert.equal(doc.updatedBy,uid);assert.equal(doc.defaultAssigneeUid,'caller');
 }
 assert.equal((await lead.get()).data().assignedToUid,'another');
 await run({staffUid:''});const d=(await ref.get()).data();assert.equal(d.enabled,false);assert.equal(d.defaultAssigneeUid,'');assert.equal(d.defaultAssigneeName,'');
});
test('unexpected legacy fields preserved rather than silently removed',async()=>{
 await ref.set({futureField:'preserve'},{merge:true});
 await assert.rejects(run({staffUid:'caller'}),{code:'failed-precondition'});
 assert.equal((await ref.get()).data().futureField,'preserve');
});
