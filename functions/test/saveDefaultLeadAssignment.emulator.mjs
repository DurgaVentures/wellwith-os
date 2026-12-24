import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {saveDefaultLeadAssignment}=await import('../lib/crm/saveDefaultLeadAssignment.js');
initializeApp({projectId:'demo-crm-default-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['caller','telecaller','active'],['caller2','telecaller','active'],['marketing','marketing','active'],['inactive','telecaller','inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+uid});
const ref=db.doc('businessSettings/crmAssignment');const lead=db.doc('leads/l1');await lead.set({assignedToUid:'another',name:'Synthetic lead'});
const expected=async()=>{const s=await ref.get(),v=s.data(),t=v?.updatedAt;return {exists:s.exists,enabled:v?.enabled===true,staffUid:v?.defaultAssigneeUid??'',staffName:v?.defaultAssigneeName??'',version:t?{seconds:t.seconds,nanoseconds:t.nanoseconds}:null};};
const input=async(staffUid)=>({staffUid,expected:await expected(),requestId:randomUUID()});
const run=(data,uid='manager')=>saveDefaultLeadAssignment.run({data,auth:uid?{uid}:undefined});
test('unsupported roles and malformed/inactive targets denied',async()=>{
 const d=await input('caller');await assert.rejects(run(d,''),{code:'unauthenticated'});
 for(const uid of ['marketing','caller','inactive','missing'])await assert.rejects(run(d,uid),{code:'permission-denied'});
 for(const v of [{...d,staffUid:'x/y'},{...d,defaultAssigneeName:'fake'}])await assert.rejects(run(v),{code:'invalid-argument'});
 for(const staffUid of ['inactive','manager','missing'])await assert.rejects(run({...d,staffUid}),{code:'failed-precondition'});
 assert.equal((await ref.get()).exists,false);
});
test('exact replay does not overwrite newer routing; stale new request denied; existing lead untouched',async()=>{
 const d=await input('caller');const r=await Promise.all([run(d,'owner'),run(d,'owner')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 const other=await input('caller2');await run(other,'admin');const before=(await ref.get()).data();
 const old=await run(d,'owner');assert.equal(old.replayed,true);assert.equal(old.defaultAssigneeName,'Synthetic caller');assert.deepEqual((await ref.get()).data(),before);
 await assert.rejects(run({...d,requestId:randomUUID()},'owner'),{code:'failed-precondition'});
 await assert.rejects(run({...d,staffUid:''},'owner'),{code:'already-exists'});
 assert.equal((await lead.get()).data().assignedToUid,'another');
 const disable=await input('');await run(disable,'manager');assert.equal((await ref.get()).data().enabled,false);
});
test('unknown legacy fields fail closed without removal',async()=>{
 await ref.update({unknownLegacy:true});const d=await input('caller');
 await assert.rejects(run(d),{code:'failed-precondition'});assert.equal((await ref.get()).data().unknownLegacy,true);
});
