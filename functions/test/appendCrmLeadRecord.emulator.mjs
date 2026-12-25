import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {appendCrmLeadRecord}=await import('../lib/crm/appendCrmLeadRecord.js');
initializeApp({projectId:'demo-crm-record-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['marketing','marketing','active'],['caller','telecaller','active'],['other','telecaller','active'],['inactive','manager','inactive'],['cashier','cashier','active']])await db.doc('users/'+uid).set({role,status,displayName:uid});
const lead=db.doc('leads/l1');await lead.set({assignedToUid:'caller',stage:'new',name:'Synthetic lead'});
const note=(extra={})=>({kind:'note',leadId:'l1',requestId:randomUUID(),text:'Synthetic note',...extra});
const comm=(extra={})=>({kind:'communication',leadId:'l1',requestId:randomUUID(),text:'Synthetic record',eventType:'prepared',...extra});
const run=(data,uid='caller')=>appendCrmLeadRecord.run({data,auth:uid?{uid,token:{}}:undefined});
test('role and assignment denial; no notes or records created',async()=>{
 await assert.rejects(run(note(),''),{code:'unauthenticated'});
 for(const uid of ['other','inactive','missing'])await assert.rejects(run(note(),uid),{code:'permission-denied'});
 await assert.rejects(run(note({leadId:'absent'}),'manager'),{code:'permission-denied'});
 assert.equal((await lead.collection('internalNotes').get()).size,0);
});
test('input bounded; do not accept delivery receipts or audit spoofing',async()=>{
 for(const d of [note({text:'x'}),note({text:'x'.repeat(1501)}),comm({text:'x'.repeat(2001)}),comm({eventType:'delivered'}),note({createdBy:'manager'}),note({leadId:'a/b'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.equal((await lead.collection('communications').get()).size,0);
});
test('private note concurrent retry immutable; authenticated actor name',async()=>{
 const d=note(),rs=await Promise.all([run(d),run(d)]);
 assert.equal(rs[0].id,rs[1].id);assert.equal(rs.filter(r=>!r.replayed).length,1);
 const records=await lead.collection('internalNotes').get();assert.equal(records.size,1);
 assert.equal(records.docs[0].data().createdBy,'caller');assert.equal(records.docs[0].data().createdByName,'caller');
 await assert.rejects(run({...d,text:'changed'}),{code:'already-exists'});
});
test('all three manual communication types only; no external messages or lead updates',async t=>{
 const fetch=t.mock.method(globalThis,'fetch',async()=>{throw Error('External send prohibited')});
 const d=comm();assert.equal((await run(d,'marketing')).replayed,false);assert.equal((await run(d,'marketing')).replayed,true);
 await run(comm({eventType:'sent_manual'}),'manager');await run(comm({eventType:'customer_replied'}));
 assert.equal((await lead.collection('communications').get()).size,3);
 assert.deepEqual((await lead.get()).data(),{assignedToUid:'caller',stage:'new',name:'Synthetic lead'});
 assert.equal(fetch.mock.callCount(),0);
});
test('deployment includes appendCrmLeadRecord',async()=>{
 const {readFile}=await import('node:fs/promises');
 const deploy=await readFile(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(deploy,/functions:appendCrmLeadRecord(?:,|\s)/);
});

test('active cashier may add an operational note to another assigned lead without altering ownership',async()=>{const result=await run(note(),'cashier');assert.ok(result.id);assert.equal((await lead.collection('internalNotes').doc(result.id).get()).data().createdBy,'cashier');assert.equal((await lead.get()).data().assignedToUid,'caller');});
