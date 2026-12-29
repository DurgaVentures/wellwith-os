import assert from 'node:assert/strict';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {claimMediaTemplate,authorizeMediaTemplatePost,recordMediaTemplateOutcome,assertNoMediaTemplateAttempt} from '../lib/whatsapp/mediaTemplateSubmission.js';
assert.equal(process.env.GCLOUD_PROJECT,'demo-wa-media-template');assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const db=getFirestore(initializeApp({projectId:process.env.GCLOUD_PROJECT}));
const draft={name:'test_sample',category:'UTILITY',language:'en',body:'Example {{1}}',examples:['Example']},media={format:'IMAGE',mimeType:'image/png',sha256:'a'.repeat(64),data:Buffer.from('not persisted'),name:'sample.png'};
try{
 for(const r of ['owner','super_admin','manager','cashier','telecaller','marketing'])await db.doc('users/'+r).set({status:'active',role:r});
 await db.doc('users/inactive').set({status:'inactive',role:'owner'});
 for(const uid of ['manager','cashier','telecaller','marketing','inactive','missing'])await assert.rejects(()=>claimMediaTemplate(db,uid,draft,media),/Only an active Owner/);
 await assertNoMediaTemplateAttempt(db,draft.name,draft.language);
 const claims=await Promise.allSettled([claimMediaTemplate(db,'owner',draft,media),claimMediaTemplate(db,'super_admin',draft,media)]);
 assert.equal(claims.filter(x=>x.status==='fulfilled').length,1);
 const claim=claims.find(x=>x.status==='fulfilled').value;
 const data=(await claim.ref.get()).data();assert.equal(data.mediaSha256,media.sha256);assert.equal(data.digest.length,64);assert.equal(data.data,undefined);assert.equal(data.handle,undefined);assert.equal(data.body,undefined);
 await assert.rejects(()=>assertNoMediaTemplateAttempt(db,draft.name,draft.language),/already attempted/);
 await claim.actor.update({status:'inactive'});await assert.rejects(()=>authorizeMediaTemplatePost(db,claim),/access has changed/);
 await claim.actor.update({status:'active'});await authorizeMediaTemplatePost(db,claim);await recordMediaTemplateOutcome(claim,'post_unconfirmed');
 await assert.rejects(()=>claimMediaTemplate(db,'owner',draft,media),/already attempted/);
 // The same generic text name/language cannot bypass an ambiguous media POST.
 let postCalls=0;const generic=async(name,language)=>{await assertNoMediaTemplateAttempt(db,name,language);postCalls++;};
 await assert.rejects(()=>generic(draft.name,draft.language),/do not switch formats/);assert.equal(postCalls,0);
 await generic(draft.name,'hi');await generic('unrelated_template',draft.language);assert.equal(postCalls,2);
 const other=await claimMediaTemplate(db,'owner',{...draft,name:'test_other_sample'},media);await authorizeMediaTemplatePost(db,other);
 await recordMediaTemplateOutcome(other,'pending','123');assert.equal((await other.ref.get()).data().providerTemplateId,'123');
 await assert.rejects(()=>generic('test_other_sample',draft.language),/already attempted/);assert.equal(postCalls,2);
 assert.equal((await db.collection('whatsappMediaTemplateSubmissions').get()).size,2);
 console.log('PASS fresh owner-only role, concurrent claims, exact digest, role loss before POST, durable unknown outcome and no raw media/handle persistence');
}finally{await db.terminate();}
