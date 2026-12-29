import {createHash} from 'node:crypto';
import {FieldValue,type Firestore} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import type {MediaTemplateBody} from './mediaTemplateProvider.js';
import type {validateTemplateMedia} from './templateMediaValidation.js';
type Media=ReturnType<typeof validateTemplateMedia>;
export const canCreateMediaTemplate=(profile:any)=>profile?.status==='active'&&['owner','super_admin'].includes(String(profile.role??''));
function mediaAttemptKey(name:string,language:string){return createHash('sha256').update(name+'\0'+language).digest('hex');}
/** A previous media attempt must not be bypassed by switching to custom text. */
export async function assertNoMediaTemplateAttempt(db:Firestore,name:string,language:string){
 const ref=db.collection('whatsappMediaTemplateSubmissions').doc(mediaAttemptKey(name,language));
 if((await ref.get()).exists)throw new HttpsError('failed-precondition','A media template submission was already attempted for this name and language. Refresh the Meta catalogue and arrange manual review; do not switch formats to retry.');
}
export async function claimMediaTemplate(db:Firestore,uid:string,draft:MediaTemplateBody,media:Media){
 const key=mediaAttemptKey(draft.name,draft.language);
 const digest=createHash('sha256').update(JSON.stringify({...draft,format:media.format,mimeType:media.mimeType,mediaSha256:media.sha256})).digest('hex');
 const actor=db.collection('users').doc(uid),ref=db.collection('whatsappMediaTemplateSubmissions').doc(key);
 await db.runTransaction(async tx=>{
   const [profile,last]=await Promise.all([tx.get(actor),tx.get(ref)]);
   if(!canCreateMediaTemplate(profile.data()))throw new HttpsError('permission-denied','Only an active Owner or Super Admin can submit media templates.');
   if(last.exists)throw new HttpsError('failed-precondition','A media template submission was already attempted. Refresh the Meta catalogue and arrange manual review before another attempt.');
   tx.create(ref,{name:draft.name,language:draft.language,category:draft.category,format:media.format,mimeType:media.mimeType,mediaSha256:media.sha256,digest,actorUid:uid,state:'preparing',updatedAt:FieldValue.serverTimestamp()});
 });
 return {ref,actor,digest,uid};
}
type Claim=Awaited<ReturnType<typeof claimMediaTemplate>>;
export async function authorizeMediaTemplatePost(db:Firestore,claim:Claim){
 await db.runTransaction(async tx=>{
  const [p,last]=await Promise.all([tx.get(claim.actor),tx.get(claim.ref)]);
  if(!canCreateMediaTemplate(p.data()))throw new HttpsError('permission-denied','Media template access has changed; no template was submitted.');
  if(last.data()?.state!=='preparing'||last.data()?.digest!==claim.digest||last.data()?.actorUid!==claim.uid)throw new HttpsError('failed-precondition','Media template attempt changed; no template was submitted.');
  tx.update(claim.ref,{state:'submitting',updatedAt:FieldValue.serverTimestamp()});
 });
}
export async function recordMediaTemplateOutcome(claim:Claim,state:'upload_unconfirmed'|'post_unconfirmed'|'pending',id?:string){
 if(state==='pending'&&(!id||!/^\d{1,64}$/.test(id)))throw Error('Invalid provider template ID.');
 await claim.ref.update({state,...(id?{providerTemplateId:id}:{}),updatedAt:FieldValue.serverTimestamp()});
}
