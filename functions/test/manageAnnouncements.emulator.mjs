import {deploymentBatches} from '../../scripts/deploy-functions-serial.mjs';
import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
process.env.GCLOUD_PROJECT='demo-pos-ci';
const {manageAnnouncements}=await import('../lib/hr/manageAnnouncements.js');
initializeApp({projectId:'demo-notices-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['owner','owner','active'],['root','super_admin','active'],['hr','hr','active'],['manager','manager','active'],['cashier','cashier','active'],['inactive','cashier','inactive']])await db.doc('users/'+uid).set({role,status});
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
 const raw=workflow.match(/node scripts\/deploy-functions-serial[.]mjs deploy (functions:[^\n]+)/)?.[1].trim();
 assert.equal(deploymentBatches(raw,'full').flat().filter(target=>target==='functions:manageAnnouncements').length,1);
});

const archive=(noticeId,expectedUpdatedAt,requestId=randomUUID(),reason='Superseded notice')=>({action:'archive',noticeId,expectedUpdatedAt,requestId,reason});
test('verified-release archive is enabled without an emulator-only override and retains the synthetic notice',async()=>{
 const {id}=await run(make(),'owner'),ref=db.doc('announcements/'+id),before=(await ref.get()).data();
 delete process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST;
 const request=archive(id,before.updatedAt.toMillis());
 const result=await run(request,'hr');
 assert.equal(result.archived,true);assert.equal(result.id,id);
 const stored=(await ref.get()).data();
 const {status,archivedAt,archivedBy,archiveReason,archiveReceiptId,...unchanged}=stored;
 const {status:previousStatus,...original}=before;
 assert.deepEqual(unchanged,original);assert.equal(previousStatus,'published');assert.equal(status,'archived');
 assert.ok(archivedAt);assert.equal(archivedBy,'hr');assert.equal(archiveReason,request.reason);
 const receipt=(await db.doc('announcementArchiveReceipts/'+archiveReceiptId).get()).data();
 assert.equal(receipt.actorUid,'hr');assert.equal(receipt.noticeId,id);
 assert.equal((await run(request,'hr')).replayed,true);
});
test('archive is role-restricted, exact-revision checked, rejects injected fields and request reuse; preserves every original field and acknowledgement',async()=>{
 process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST='true';
 try{
  const {id}=await run(make(),'owner'),ref=db.doc('announcements/'+id);
  await run({action:'acknowledge',noticeId:id},'cashier');
  const before=(await ref.get()).data(),request=archive(id,before.updatedAt.toMillis());
  await assert.rejects(run(request,''),{code:'unauthenticated'});
  for(const uid of ['manager','cashier','inactive','missing'])await assert.rejects(run(request,uid),{code:'permission-denied'});
  for(const payload of [{...request,expectedUpdatedAt:'bad'},{...request,requestId:'wrong'},{...request,reason:'x'.repeat(501)},{...request,archivedBy:'forged'},{...request,readBy:[]}])await assert.rejects(run(payload),{code:'invalid-argument'});
  await assert.rejects(run({...request,expectedUpdatedAt:request.expectedUpdatedAt-1}),{code:'failed-precondition'});
  assert.deepEqual((await ref.get()).data(),before);
  const result=await Promise.all([run(request),run(request)]);
  assert.equal(result.filter(x=>!x.replayed).length,1);assert.ok(result.every(x=>x.id===id&&x.archived));
  const stored=(await ref.get()).data();
  const {status,archivedAt,archivedBy,archiveReason,archiveReceiptId,...unchanged}=stored;
  const {status:previousStatus,...original}=before;
  assert.deepEqual(unchanged,original);assert.equal(previousStatus,'published');assert.equal(status,'archived');assert.ok(archivedAt);assert.equal(archivedBy,'hr');assert.equal(archiveReason,'Superseded notice');assert.deepEqual(stored.readBy,['cashier']);
  const receipt=(await db.doc('announcementArchiveReceipts/'+archiveReceiptId).get()).data();
  assert.equal(receipt.actorUid,'hr');assert.equal(receipt.noticeId,id);assert.equal(receipt.fingerprint.length,64);assert.equal(receipt.reason,'Superseded notice');assert.ok(receipt.archivedAt);
  await assert.rejects(run({...request,reason:'different'}),{code:'already-exists'});
  await assert.rejects(run(request,'root'),{code:'failed-precondition'});
  const other=await run(make(),'owner');await assert.rejects(run({...request,noticeId:other.id}),{code:'already-exists'});
  assert.equal((await db.doc('announcements/'+other.id).get()).data().status,'published');
  await assert.rejects(run({action:'acknowledge',noticeId:id},'manager'),{code:'failed-precondition'});
  await assert.rejects(run({action:'update',noticeId:id,expectedUpdatedAt:request.expectedUpdatedAt,notice:valid}),{code:'failed-precondition'});
  assert.deepEqual((await ref.get()).data(),stored);
 }finally{delete process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST;}
});
test('archive races against staff acknowledgements without losing a committed receipt',async()=>{
 process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST='true';
 try{
  const {id}=await run(make(),'root'),ref=db.doc('announcements/'+id),before=(await ref.get()).data();
  const r=await Promise.allSettled([run(archive(id,before.updatedAt.toMillis()),'root'),run({action:'acknowledge',noticeId:id},'cashier')]);
  assert.equal(r[0].status,'fulfilled');const after=(await ref.get()).data();
  assert.equal(after.status,'archived');assert.equal(after.archivedBy,'root');
  assert.equal(after.readBy.includes('cashier'),r[1].status==='fulfilled');
  assert.equal(after.updatedAt.toMillis(),before.updatedAt.toMillis());
 }finally{delete process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST;}
});

test('legacy notice without edit timestamp can be archived without replacing original fields; malformed revision fails closed',async()=>{
 process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST='true';
 try{
  const legacy={...valid,recordType:'announcement',status:'published',createdBy:'hr',readBy:['cashier']};
  await db.doc('announcements/legacy-unversioned').set(legacy);
  const result=await run(archive('legacy-unversioned',null),'owner');
  assert.equal(result.archived,true);
  const record=(await db.doc('announcements/legacy-unversioned').get()).data();
  assert.deepEqual(record.readBy,legacy.readBy);assert.equal(record.createdBy,legacy.createdBy);assert.equal(record.updatedAt,undefined);assert.equal(record.status,'archived');
  await db.doc('announcements/malformed-version').set({...legacy,updatedAt:'not-a-timestamp'});
  await assert.rejects(run(archive('malformed-version',null),'owner'),{code:'failed-precondition'});
  assert.equal((await db.doc('announcements/malformed-version').get()).data().status,'published');
 }finally{delete process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST;}
});
