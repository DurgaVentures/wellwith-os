import {createHash} from 'node:crypto';
import {getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const sources = {
 supplierPayment: {collection:'supplierPaymentRequests',reference:'paymentNo',roles:['accounts','owner','super_admin']},
 customerReceipt: {collection:'customerReceiptRequests',reference:'receiptNo',roles:['accounts','manager','owner','super_admin']},
 journalEntry: {collection:'journalEntryRequests',reference:'entryNo',roles:['accounts','owner','super_admin']}
} as const;
type Kind=keyof typeof sources;

// Staged, read-only, caller-owned confirmation lookup for recovery after page refresh.
// Never accept a caller UID, collection name, digest, or arbitrary record identifier.
// Missing receipt is not negative confirmation: an original request may still be in flight.
export const lookupFinancialWriteReceipt=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='kind,requestId'||typeof d.kind!=='string'||!Object.hasOwn(sources,d.kind)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid financial request reference.');
 const source=sources[d.kind as Kind],db=getFirestore(),id=createHash('sha256').update(uid+':'+d.requestId.toLowerCase()).digest('hex');
 const allowed=(profile:any)=>profile?.status==='active'&&(source.roles as readonly string[]).includes(profile.role);
 const actor=db.doc('users/'+uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Financial module access required.');
 return db.runTransaction(async tx=>{
  const profile=await tx.get(actor);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Financial module access required.');
  const receipt=await tx.get(db.collection(source.collection).doc(id));
  if(!receipt.exists)return {status:'unconfirmed' as const};
  const p=receipt.data()!,reference=p[source.reference];
  if(p.uid!==uid||typeof p.digest!=='string'||!/^[a-f0-9]{64}$/.test(p.digest)||typeof reference!=='string'||!reference||reference.length>120)throw new HttpsError('failed-precondition','Financial receipt requires review.');
  return {status:'committed' as const,reference};
 });
});
