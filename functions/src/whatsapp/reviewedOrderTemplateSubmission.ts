import { FieldValue, type Firestore, type DocumentReference } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { getReviewedOrderTemplate } from './reviewedOrderTemplates.js';

/** Existing template manager role policy is supplied by the registered entry point. */
export async function claimReviewedTemplateSubmission(db:Firestore,uid:string,name:string,staffRoles:ReadonlySet<string>) {
  if (!uid || !getReviewedOrderTemplate(name)) throw new HttpsError('invalid-argument','Invalid reviewed template.');
  const ref=db.collection('whatsappReviewedTemplateSubmissions').doc(name);
  const actor=db.collection('users').doc(uid);
  await db.runTransaction(async tx=>{
    const [profile,previous]=await Promise.all([tx.get(actor),tx.get(ref)]);
    if (profile.data()?.status!=='active'||!staffRoles.has(String(profile.data()?.role??''))||profile.data()?.role==='cashier') {
      throw new HttpsError('permission-denied','Your role cannot manage templates.');
    }
    if(previous.exists) throw new HttpsError('failed-precondition','Submission already attempted. Refresh the Meta template list; a missing result requires manual review before another attempt.');
    tx.create(ref,{name,language:'en',actorUid:uid,state:'submitting',updatedAt:FieldValue.serverTimestamp()});
  });
  return ref;
}
/** Never clears the attempt, even after an unknown provider response. */
export async function recordReviewedTemplateOutcome(ref:DocumentReference,id:string|null) {
  if(id && !/^\d{1,64}$/.test(id)) throw Error('Invalid provider template identifier.');
  await ref.update({state:id?'pending':'unconfirmed',...(id?{providerTemplateId:id}:{}),updatedAt:FieldValue.serverTimestamp()});
}
