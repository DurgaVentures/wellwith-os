import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {correctCrmLeadRecords}=await import('../lib/crm/correctCrmLeadRecords.js');
initializeApp({projectId:'demo-crm-correction-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['manager','manager'],['owner','owner'],['marketing','marketing'],['caller','telecaller']])await db.doc('users/'+uid).set({role,status:'active',displayName:'Synthetic '+uid});
const lead={name:'Synthetic lead',leadNo:'LD-000001',mobile:'0000000000',stage:'new',estimatedValue:0,createdBy:'manager',createdAt:Timestamp.fromMillis(0),source:'WhatsApp',priority:'normal',followUpDate:'',assignedToUid:'caller',customerId:'synthetic-customer'};
await db.doc('leads/one').set(lead);await db.doc('leads/two').set({...lead,leadNo:'LD-000002'});await db.doc('leads/converted').set({...lead,leadNo:'LD-000003',stage:'converted',estimatedValue:100});
const t=(id,leadNo,stage='new',before={priority:'normal'})=>({id,leadNo,stage,before});
const input=(extra={})=>({requestId:randomUUID(),reason:'Synthetic reviewed correction',changes:{priority:'high'},targets:[t('one','LD-000001')],...extra});
const run=(d,uid='manager')=>correctCrmLeadRecords.run({data:d,auth:uid?{uid}:undefined});
test('unauthenticated, marketing and telecaller denied; stale snapshot and invalid date fail atomically',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const role of ['marketing','caller'])await assert.rejects(run(input(),role),{code:'permission-denied'});
 await assert.rejects(run(input({targets:[t('one','LD-000001'),t('two','LD-000002')]})),{code:'invalid-argument'});
 await assert.rejects(run(input({targets:[t('one','LD-000001','new',{priority:'low'})]})),{code:'failed-precondition'});
 await assert.rejects(run(input({changes:{followUpDate:'2026-02-31'}})),{code:'invalid-argument'});
 assert.deepEqual((await db.doc('leads/one').get()).data(),lead);
});
test('reject fabricated conversion, reopening conversion and Lost without reason',async()=>{
 await assert.rejects(run(input({changes:{source:'POS Store'},targets:[t('one','LD-000001','new',{source:'WhatsApp'})]})),{code:'invalid-argument'});
 await assert.rejects(run(input({changes:{stage:'converted'}})),{code:'invalid-argument'});
 await assert.rejects(run(input({changes:{stage:'new'},targets:[t('converted','LD-000003','converted',{stage:'converted'})]})),{code:'failed-precondition'});
 await assert.rejects(run(input({changes:{stage:'lost'},targets:[t('one','LD-000001','new',{stage:'new'})]})),{code:'failed-precondition'});
});
test('atomic single-lead correction, exact retry, canonical audit and no identity changes',async()=>{
 const d=input(),r=await Promise.all([run(d,'owner'),run(d,'owner')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 for(const id of ['one']){const l=(await db.doc('leads/'+id).get()).data(),h=await db.doc('leads/'+id).collection('dataCorrectionHistory').get();assert.equal(l.priority,'high');assert.equal(l.customerId,lead.customerId);assert.equal(l.assignedToUid,lead.assignedToUid);assert.equal(h.size,1);assert.deepEqual(h.docs[0].data().before,{priority:'normal'});assert.deepEqual(h.docs[0].data().after,{priority:'high'});}
 await assert.rejects(run({...d,reason:'Different reason'},'owner'),{code:'already-exists'});
 const noChange=await run(input({targets:[t('one','LD-000001','new',{priority:'high'})]}));assert.equal(noChange.changed,0);
 assert.equal((await db.doc('leads/one').collection('dataCorrectionHistory').get()).size,1);
 assert.equal((await db.doc('leads/two').get()).data().priority,'normal');
});

test('explicit corrected date becomes date-only due anchor; terminal correction clears worker anchors without altering canonical audit',async()=>{
 const ref=db.doc('leads/derived');await ref.set({...lead,leadNo:'LD-000099',followUpDate:'2099-01-01',nextFollowUpAt:Timestamp.fromMillis(Date.parse('2099-01-01T05:00:00Z')),followUpPrecision:'minute',followUpAlertDueAt:Timestamp.fromMillis(1),staleReviewAt:Timestamp.fromMillis(1),lostReason:'Synthetic explicit reason'});
 const d=input({changes:{followUpDate:'2099-01-02'},targets:[t('derived','LD-000099','new',{followUpDate:'2099-01-01'})]});assert.equal((await run(d)).changed,1);
 let l=(await ref.get()).data();assert.equal(l.followUpPrecision,'date');assert.equal(l.nextFollowUpAt.toMillis(),Date.parse('2099-01-01T18:30:00Z'));assert.equal(l.followUpAlertDueAt.toMillis(),Date.parse('2099-01-02T18:30:00Z'));
 const history=await ref.collection('dataCorrectionHistory').get();assert.deepEqual(history.docs[0].data().before,{followUpDate:'2099-01-01'});assert.deepEqual(history.docs[0].data().after,{followUpDate:'2099-01-02'});
 assert.equal((await run(input({changes:{stage:'lost'},targets:[t('derived','LD-000099','new',{stage:'new'})]}))).changed,1);
 l=(await ref.get()).data();assert.equal(l.stage,'lost');assert.equal(l.followUpAlertDueAt,null);assert.equal(l.staleReviewAt,null);assert.equal(l.followUpDate,'2099-01-02');
});
