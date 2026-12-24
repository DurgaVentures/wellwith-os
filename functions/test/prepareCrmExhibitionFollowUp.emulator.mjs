import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {prepareCrmExhibitionFollowUp}=await import('../lib/crm/prepareCrmExhibitionFollowUp.js');
initializeApp({projectId:'demo-exhibition-followup-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['marketing','marketing','active'],['caller','telecaller','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status});
const orig={name:'Synthetic',mobile:'0000000000',source:'POS Exhibition',stage:'new',estimatedValue:1,createdBy:'manager',createdAt:Timestamp.fromMillis(0),customerId:'synthetic-customer',assignedToUid:'caller',followUpDate:'',notes:'Original note'};
await db.doc('leads/l1').set(orig);await db.doc('leads/other').set({...orig,source:'WhatsApp'});await db.doc('leads/converted').set({...orig,stage:'converted'});await db.doc('leads/campaign').set({...orig,campaignId:'gone',campaignCode:'X',campaignName:'X'});
const data=leadId=>({leadId,requestId:randomUUID()});
const run=(d,uid='manager')=>prepareCrmExhibitionFollowUp.run({data:d,auth:uid?{uid}:undefined});
test('scope only previously permitted management role, source and stage',async()=>{
 for(const uid of ['caller','inactive','missing'])await assert.rejects(run(data('l1'),uid),{code:'permission-denied'});
 await assert.rejects(run(data('l1'),''),{code:'unauthenticated'});
 await assert.rejects(run({...data('l1'),stage:'converted'}),{code:'invalid-argument'});
 for(const id of ['other','converted','campaign','missing'])await assert.rejects(run(data(id)),{code:'failed-precondition'});
 assert.deepEqual((await db.doc('leads/l1').get()).data(),orig);
});
test('management quick action only changes stage and server actor; exact retry one receipt',async()=>{
 const d=data('l1'),r=await Promise.all([run(d,'marketing'),run(d,'marketing')]);assert.equal(r.filter(x=>!x.replayed).length,1);
 const l=(await db.doc('leads/l1').get()).data();assert.equal(l.stage,'follow_up');assert.equal(l.updatedBy,'marketing');
 const {updatedAt,updatedBy,stage,...rest}=l;const {stage:_,...originalRest}=orig;assert.deepEqual(rest,originalRest);
 assert.equal((await db.collection('crmExhibitionPreparationRequests').get()).size,1);
 await assert.rejects(run({...d,leadId:'other'},'marketing'),{code:'already-exists'});
 await assert.rejects(run(data('l1'),'manager'),{code:'failed-precondition'});
});
