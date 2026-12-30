import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
initializeApp({projectId:'demo-crm-cleanup-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const {handleCrmLegacyCleanup}=await import('../lib/crm/cleanupCrmLegacyLeads.js');
const {correctCrmLeadRecords}=await import('../lib/crm/correctCrmLeadRecords.js');
const policy={counts:{Exhibition:1,'POS Store':2,'POS Exhibition':1},minWhatsapp:1,runId:'test',batchSize:2};
const invoke=(uid,action,digest)=>handleCrmLegacyCleanup(db,uid,{action,...(digest?{digest}:{})},policy);
const record={name:'Synthetic',mobile:'0000000000',customerId:'synthetic',createdAt:Timestamp.fromMillis(1234),source:'POS Store',notes:'restore this exact data'};
for(const [uid,role] of [['super','super_admin'],['owner','owner'],['caller','telecaller']])await db.doc('users/'+uid).set({role,status:'active'});
await Promise.all([db.doc('leads/store').set(record),db.doc('leads/change').set(record),db.doc('leads/exhibition').set({...record,source:'Exhibition'}),db.doc('leads/linked').set({...record,source:'POS Exhibition'}),db.doc('leads/whatsapp').set({...record,source:'WhatsApp'}),db.doc('whatsappWorkflowLeadLinks/test').set({leadId:'linked'}),db.doc('customers/synthetic').set({name:'Synthetic customer'}),db.doc('sales/synthetic').set({total:100,sourceLeadId:'store'}),db.doc('leads/store/activities/synthetic').set({type:'call'})]);
test('only active super admin; exact callable route and no role expansion',async()=>{
 for(const uid of ['owner','caller','missing'])await assert.rejects(()=>invoke(uid,'cleanupPreview'),e=>e.code==='permission-denied');
 await assert.rejects(()=>correctCrmLeadRecords.run({data:{action:'cleanupPreview'},auth:{uid:'owner',token:{}}}),e=>e.code==='permission-denied');
 const review=await correctCrmLeadRecords.run({data:{action:'cleanupPreview'},auth:{uid:'super',token:{}}});assert.equal(review.scopeMatches,false,'registered callable keeps fixed production scope');
});
test('preview is read-only, scope/digest drift blocks, resumable archive and retained references',async()=>{
 const first=await invoke('super','cleanupPreview');assert.equal(first.scopeMatches,true);assert.equal(first.eligible,3);assert.equal(first.protected,1);assert.equal((await db.doc('crmLeadCleanupArchive/test').get()).exists,false);
 await db.doc('leads/change').update({notes:'changed before start'});await assert.rejects(()=>invoke('super','cleanupStart',first.digest),e=>e.code==='failed-precondition');
 const second=await invoke('super','cleanupPreview');const started=await invoke('super','cleanupStart',second.digest);assert.equal(started.state,'running');assert.equal((await invoke('super','cleanupStart',second.digest)).processed,0);
 // Revisions and new WhatsApp links after preview must not be deleted.
 await db.doc('leads/change').update({notes:'changed after start'});await db.doc('whatsappWorkflowRuns/synthetic').set({leadId:'exhibition'});
 await db.doc('users/super').update({status:'inactive'});await assert.rejects(()=>invoke('super','cleanupBatch'),e=>e.code==='permission-denied');await db.doc('users/super').update({status:'active'});
 const batch=await invoke('super','cleanupBatch');assert.equal(batch.processed,2);assert.equal(batch.state,'running');const done=await invoke('super','cleanupBatch');assert.equal(done.state,'complete');assert.equal(done.archived,1);assert.equal(done.changed,1);assert.equal(done.held,1);
 assert.equal((await invoke('super','cleanupBatch')).archived,1,'idempotent terminal replay');
 const verification=await invoke('super','cleanupVerify');assert.equal(verification.verified,true);assert.equal(verification.backups,1);assert.equal(verification.whatsappNow,1);assert.equal(verification.remainingNonWhatsapp,3);
 assert.equal((await db.doc('leads/store').get()).exists,false);for(const id of ['change','linked','exhibition','whatsapp'])assert.equal((await db.doc('leads/'+id).get()).exists,true);
 const archive=(await db.doc('crmLeadCleanupArchive/test/records/store').get()).data();assert.deepEqual(archive.data,record);assert.equal(archive.originalPath,'leads/store');
 for(const path of ['customers/synthetic','sales/synthetic','leads/store/activities/synthetic','whatsappWorkflowLeadLinks/test'])assert.equal((await db.doc(path).get()).exists,true);
});
