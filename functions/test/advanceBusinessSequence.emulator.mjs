import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {previewBusinessSequence,advanceBusinessSequence}=await import('../lib/administration/advanceBusinessSequence.js');
initializeApp({projectId:'demo-sequences-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['inactive','super_admin','inactive']])await db.doc('users/'+uid).set({role,status});
const preview=(channel,uid='admin')=>previewBusinessSequence.run({data:{channel},auth:uid?{uid}:undefined});
const run=(data,uid='admin')=>advanceBusinessSequence.run({data,auth:uid?{uid}:undefined});
const payload=async(channel,next)=>{const {count,migrationStatus,...expected}=await preview(channel);return {channel,next,expected,requestId:randomUUID()};};
test('only active super admin; input schema; no existing invoice or new sequence mutated',async()=>{
 const d=await payload('store',1);
 for(const uid of ['owner','inactive']){await assert.rejects(preview('store',uid),{code:'permission-denied'});await assert.rejects(run(d,uid),{code:'permission-denied'});}
 await assert.rejects(run(d,''),{code:'unauthenticated'});await assert.rejects(run({...d,next:0}),{code:'invalid-argument'});
 await assert.rejects(run({...d,extra:true}),{code:'invalid-argument'});
 assert.equal((await db.collection('invoiceSequences').get()).size,0);
});
test('historical max across prefixes; init and exact retries; stale review; no history edits',async()=>{
 const {financialYear:fy}=await preview('store'),id='store_'+fy.replace('-','_');
 await db.doc('sales/old').set({invoiceNo:'OLD-'+fy+'/000099',channel:'store',invoiceSequenceId:id,invoiceSequenceNumber:99});
 await db.doc('sales/other').set({invoiceNo:'ONL-'+fy+'/000500',channel:'online'});
 let d=await payload('store',99);await assert.rejects(run(d),{code:'failed-precondition'});
 d=await payload('store',100);const receipts=await Promise.all([run(d),run(d)]);assert.equal(receipts.filter(x=>!x.replayed).length,1);
 const ref=db.doc('invoiceSequences/'+id),s=(await ref.get()).data();assert.equal(s.lastNumber,99);assert.equal(s.lastManualAdjustmentTo,100);
 const newer=await payload('store',110);await run(newer);
 await run(d);assert.equal((await ref.get()).data().lastNumber,109);
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
 await assert.rejects(run({...d,next:101}),{code:'already-exists'});
 assert.equal((await db.doc('sales/old').get()).data().invoiceNo,'OLD-'+fy+'/000099');
 const stale=await payload('store',120);await db.doc('sales/late').set({invoiceNo:'INV-'+fy+'/000115',channel:'store'});
 await assert.rejects(run(stale),{code:'failed-precondition'});
 assert.equal((await ref.get()).data().lastNumber,109);
});
test('lead numeric max handles mixed widths, renumber lock and missing sequence',async()=>{
 const lead=db.doc('invoiceSequences/crm_leads_permanent');
 await db.doc('leads/one').set({leadNo:'LD-9'});await db.doc('leads/two').set({leadNo:'LD-00100'});await db.doc('leads/ex').set({leadNo:'EXH-999999999'});
 assert.equal((await preview('lead')).highest,100);
 await assert.rejects(run(await payload('lead',101)),{code:'failed-precondition'});
 await lead.set({series:'crm_leads',financialYear:'PERMANENT',lastNumber:9,lastLeadId:'one',renumbering:true});
 await assert.rejects(run(await payload('lead',101)),{code:'failed-precondition'});
 await lead.update({renumbering:false});
 await assert.rejects(run(await payload('lead',100)),{code:'failed-precondition'});
 await run(await payload('lead',101));assert.equal((await lead.get()).data().lastNumber,100);
 assert.equal((await db.doc('leads/one').get()).data().leadNo,'LD-9');
});
test('ambiguous invoice collision and invalid linked number fail closed',async()=>{
 const {financialYear:fy}=await preview('exhibition');
 await db.doc('sales/collision').set({invoiceNo:'EX-'+fy+'/000111',channel:'store'});
 await assert.rejects(preview('exhibition'),{code:'failed-precondition'});
});
