import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {distributeCrmLeads}=await import('../lib/crm/distributeCrmLeads.js');
initializeApp({projectId:'demo-crm-distrib-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status,name] of [['manager','manager','active','Manager'],['marketing','marketing','active','Marketing'],['a','telecaller','active','Alpha'],['b','telecaller','active','Beta'],['inactive','telecaller','inactive','Inactive']])await db.doc('users/'+uid).set({role,status,displayName:'Synthetic '+name});
const base={name:'Synthetic lead',mobile:'0000000001',stage:'new',estimatedValue:0,assignedToUid:'',assignedTo:'',priority:'normal',createdAt:Timestamp.fromMillis(20000)};
for(const [id,extra] of [['existing',{assignedToUid:'a',assignedTo:'Synthetic Alpha'}],['closed',{stage:'converted',assignedToUid:'b'}],['high',{priority:'high'}],['normal',{priority:'normal',createdAt:Timestamp.fromMillis(10000)}],['low',{priority:'low'}],['untouched',{}],['stale',{assignedToUid:'b',assignedTo:'Synthetic Beta'}]])await db.doc('leads/'+id).set({...base,leadNo:'TEST-'+id,...extra});
const t=id=>({id,leadNo:'TEST-'+id});
const data=(extra={})=>({requestId:randomUUID(),targets:[t('low'),t('normal'),t('high'),t('stale'),t('closed')],...extra});
const run=(d,uid='manager')=>distributeCrmLeads.run({data:d,auth:uid?{uid}:undefined});
test('unauthenticated, telecaller, stale identity and duplicates denied without mutations',async()=>{
 await assert.rejects(run(data(),''),{code:'unauthenticated'});await assert.rejects(run(data(),'a'),{code:'permission-denied'});
 await assert.rejects(run(data({targets:[t('high'),{id:'normal',leadNo:'Wrong'}]})),{code:'failed-precondition'});
 await assert.rejects(run(data({targets:[t('high'),t('high')]})),{code:'invalid-argument'});
 assert.equal((await db.doc('leads/high').get()).data().assignedToUid,'');
});
test('balances only reviewed still-open records, high first, skips assigned/closed; exact replay',async()=>{
 const d=data(),r=await Promise.all([run(d,'marketing'),run(d,'marketing')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 assert.equal(r[0].completed,3);assert.equal(r[0].skipped,2);assert.equal(r[0].staffCount,2);
 for(const [id,want] of [['high','a'],['normal','b'],['low','a']]){const l=(await db.doc('leads/'+id).get()).data();assert.equal(l.assignedToUid,want);assert.equal(l.stage,'new');const h=await db.doc('leads/'+id).collection('assignmentHistory').get();assert.equal(h.size,1);assert.equal(h.docs[0].data().newAssignedToUid,want);}
 assert.equal((await db.doc('leads/untouched').get()).data().assignedToUid,'');
 await assert.rejects(run({...d,targets:[t('untouched')]},'marketing'),{code:'already-exists'});
});
test('does not assign newly unseen leads, skips formerly eligible closed record and honors actual workload',async()=>{
 const d=data({targets:[t('untouched'),t('closed')]});const r=await run(d);assert.equal(r.completed,1);assert.equal(r.skipped,1);
 assert.equal((await db.doc('leads/untouched').get()).data().assignedToUid,'b');
});
