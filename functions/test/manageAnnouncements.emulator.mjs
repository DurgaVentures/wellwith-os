import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {manageAnnouncements}=await import('../lib/hr/manageAnnouncements.js');
initializeApp({projectId:'demo-notices-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['hr','hr','active'],['manager','manager','active'],['cashier','cashier','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status});
const valid={title:'Synthetic notice',body:'Demo announcement only',category:'General',priority:'normal',expiryDate:new Date(Date.now()+86400000).toISOString().slice(0,10)};
const make=(notice=valid,requestId=randomUUID())=>({action:'create',notice,requestId});
const run=(data,uid='hr')=>manageAnnouncements.run({auth:uid?{uid}:undefined,data});
test('unauthenticated, normal staff and inactive roles cannot publish/modify',async()=>{
 await assert.rejects(run(make(),''),{code:'unauthenticated'});for(const uid of ['manager','cashier','inactive','missing'])await assert.rejects(run(make(),uid),{code:'permission-denied'});
 await assert.rejects(run({action:'delete',noticeId:'missing'}),{code:'invalid-argument'});
 for(const notice of [{...valid,title:''},{...valid,body:''},{...valid,category:'unknown'},{...valid,priority:'bad'},{...valid,expiryDate:'2020-01-01'},{...valid,expiryDate:'9999-02-30'}])await assert.rejects(run(make(notice)),{code:'invalid-argument'});
 assert.equal((await db.collection('announcements').get()).size,0);
});
test('create replay atomic and changed request cannot overwrite',async()=>{
 const request=make();const result=await Promise.all([run(request),run(request)]);
 assert.equal(result[0].id,result[1].id);assert.equal(result.filter(x=>!x.replayed).length,1);
 await assert.rejects(run({...request,notice:{...valid,title:'Changed'}}),{code:'already-exists'});
 const doc=(await db.doc('announcements/'+result[0].id).get()).data();assert.equal(doc.createdBy,'hr');assert.equal(doc.status,'published');assert.deepEqual(doc.readBy,[]);
});
test('staff acknowledge only own UID, duplicate/concurrent idempotent, edits preserve receipts',async()=>{
 const result=await run(make(),'owner'),ref=db.doc('announcements/'+result.id);const before=(await ref.get()).data();
 const request={action:'acknowledge',noticeId:ref.id,readBy:['fake']};
 await Promise.all([run(request,'cashier'),run(request,'cashier'),run(request,'manager')]);
 let current=(await ref.get()).data();assert.deepEqual(new Set(current.readBy),new Set(['cashier','manager']));assert.equal(current.updatedAt.toMillis(),before.updatedAt.toMillis());
 await assert.rejects(run(request,'inactive'),{code:'permission-denied'});
 await run({action:'update',noticeId:ref.id,expectedUpdatedAt:current.updatedAt.toMillis(),notice:{...valid,body:'Updated synthetic body'}},'hr');
 current=(await ref.get()).data();assert.equal(current.body,'Updated synthetic body');assert.equal(current.createdBy,'owner');assert.deepEqual(new Set(current.readBy),new Set(['cashier','manager']));
 await assert.rejects(run({action:'update',noticeId:ref.id,expectedUpdatedAt:before.updatedAt.toMillis(),notice:valid},'hr'),{code:'failed-precondition'});
});
test('missing, unpublished, expired and malformed receipts cannot acknowledge',async()=>{
 await db.doc('announcements/draft').set({...valid,status:'draft',recordType:'announcement',readBy:[]});
 await db.doc('announcements/expired').set({...valid,status:'published',recordType:'announcement',expiryDate:'2020-01-01',readBy:[]});
 await db.doc('announcements/bad').set({...valid,status:'published',recordType:'announcement',readBy:'fake'});
 await assert.rejects(run({action:'acknowledge',noticeId:'missing'},'cashier'),{code:'not-found'});
 for(const id of ['draft','expired','bad'])await assert.rejects(run({action:'acknowledge',noticeId:id},'cashier'),{code:'failed-precondition'});
 assert.equal((await db.doc('announcements/bad').get()).data().readBy,'fake');
});

test('deploy target includes callable',()=>{
 const workflow=fs.readFileSync(new URL('../../.github/workflows/deploy-role-claim-functions.yml',import.meta.url),'utf8');
 assert.match(workflow,/firebase deploy --only[^\n]*functions:manageAnnouncements(?:,|\s)/);
});
