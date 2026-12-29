import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { claimReviewedTemplateSubmission, recordReviewedTemplateOutcome } from '../lib/whatsapp/reviewedOrderTemplateSubmission.js';
assert.equal(process.env.GCLOUD_PROJECT,'demo-wa-reviewed-template');
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8080');
const db=getFirestore(initializeApp({projectId:process.env.GCLOUD_PROJECT}));
const roles=new Set(['super_admin','owner','manager','marketing','telecaller','cashier']);
const a='wellwith_order_received_v1',b='wellwith_order_packed_v1';
try {
 for(const role of [...roles,'inventory_manager']) await db.doc('users/'+role).set({role,status:'active'});
 await db.doc('users/inactive').set({role:'owner',status:'inactive'});
 for(const uid of ['cashier','inventory_manager','inactive','missing']) await assert.rejects(()=>claimReviewedTemplateSubmission(db,uid,a,roles),/cannot manage templates/);
 await assert.rejects(()=>claimReviewedTemplateSubmission(db,'owner','wellwith_order_confirmed_v1',roles),/Invalid reviewed template/);
 assert.equal((await db.collection('whatsappReviewedTemplateSubmissions').get()).size,0);
 const pair=await Promise.allSettled([claimReviewedTemplateSubmission(db,'owner',a,roles),claimReviewedTemplateSubmission(db,'manager',a,roles)]);
 assert.equal(pair.filter(x=>x.status==='fulfilled').length,1);
 const ref=pair.find(x=>x.status==='fulfilled').value;
 await recordReviewedTemplateOutcome(ref,null);
 assert.equal((await ref.get()).data().state,'unconfirmed');
 await assert.rejects(()=>claimReviewedTemplateSubmission(db,'owner',a,roles),/already attempted/);
 const second=await claimReviewedTemplateSubmission(db,'telecaller',b,roles);
 await recordReviewedTemplateOutcome(second,'12345');
 assert.equal((await second.get()).data().state,'pending');
 await assert.rejects(()=>claimReviewedTemplateSubmission(db,'marketing',b,roles),/already attempted/);
 assert.equal((await db.collection('whatsappReviewedTemplateSubmissions').get()).size,2);
 console.log('PASS role guards, exact names, concurrent lock, unknown outcome, cross-actor retry and independent preset');
}finally{await db.terminate();}
