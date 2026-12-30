/** Reuses one immutable verified INR1 owner pilot as identity evidence,
 * not a new payment or marketing consent. No provider or payment requests. */
import {createHash,randomBytes} from 'node:crypto';
import {getApps,getApp} from 'firebase-admin/app';
import {getAuth} from 'firebase-admin/auth';
import {FieldValue,getFirestore,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {readLinearDefinition} from './linearWorkflowRuntimeRehearsal.js';
import type {LinearScope} from './linearWorkflowRuntime.js';
import {requirePrivateOwnerBasis,requirePrivateOwnerHistoricalEvidence,requirePrivateOwnerReviewSource,privateOwnerIdentityCurrent,type PrivateOwnerAuthReader as AuthReader} from './privateOwnerPilotProof.js';
export {currentPrivateOwnerAuth as currentLinearOwnerAuth} from './privateOwnerPilotProof.js';
import {LINEAR_OWNER_KEYWORD_LIVE_RELEASE} from './linearKeywordRelease.js';
export {LINEAR_OWNER_PILOT_ACTIVATION_ENABLED} from './linearKeywordRelease.js';
const PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const pilotPath='whatsappOwnerVerificationPilot/one-live-inr-v1',payPath='whatsappOwnerPaymentVerifications/one-live-inr-v1';
const heads='whatsappLinearWorkflowHeads',versions='whatsappLinearWorkflowVersions',activations='whatsappLinearWorkflowActivations',reviews='whatsappLinearOwnerPilotReviews',receipts='whatsappLinearOwnerPilotReceipts';
const ttl=15*60000,reviewTtl=5*60000;
type Row=Record<string,any>;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex'),hash=(s:unknown)=>sha(JSON.stringify(s));
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uid=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[1-9]\d{0,39}$/.test(s);
const positive=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>0;
const role=(r:Row|undefined)=>r?.status==='active'&&r.role==='super_admin';
const exact=(x:Row,keys:string[])=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).length===keys.length&&keys.every(k=>Object.hasOwn(x,k));
const scopeOk=(s:LinearScope)=>!!s&&id(s.accountId)&&id(s.phoneNumberId);
const same=(a:Row|undefined,b:LinearScope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const scopeKey=(s:LinearScope)=>hash(['linear-scope-v1',s.accountId,s.phoneNumberId]);
const vId=(s:LinearScope,v:number)=>hash(['linear-version-v1',scopeKey(s),v]);
const fail=(s:string):never=>{throw new HttpsError('failed-precondition',s);};
const rev=(s:DocumentSnapshot)=>s.updateTime?sha(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const stamp=()=>FieldValue.serverTimestamp();
async function readProof(db:Firestore,tx:Transaction,actorUid:string,scope:LinearScope,now:number,auth:AuthReader){
 const user=await tx.get(db.doc('users/'+actorUid));if(!role(user.data()))throw new HttpsError('permission-denied','Only the verified active Super Admin may arm this test.');
 const [pSnap,rSnap,hSnap]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(payPath)),tx.get(db.doc(heads+'/'+scopeKey(scope)))]),h=hSnap.data();
 const {p,r}=requirePrivateOwnerBasis(actorUid,scope,pSnap.data(),rSnap.data());
 if(!h||h.schema!==1||h.state!=='published_configuration'||!same(h.scope,scope)||!positive(h.version)||!positive(h.epoch)||h.versionId!==vId(scope,h.version)||!uuid(h.draftId)||!positive(h.draftRevision))return fail('Publish the exact original saved keyword configuration first.');
 const msgBase='whatsappConversations/'+p.conversationId+'/messages/',convRef=db.doc('whatsappConversations/'+p.conversationId);
 const [receipt,keyword,confirm,accepted,version,draft,conv,history,staff,stop1,stop2,stop3]=await Promise.all([
  tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+r.reference)),tx.get(db.doc(msgBase+p.keywordMessageId)),tx.get(db.doc(msgBase+p.confirmMessageId)),tx.get(db.doc(msgBase+sha(scope.phoneNumberId+':'+p.confirmWamid))),tx.get(db.doc(versions+'/'+h.versionId)),tx.get(db.doc('whatsappWorkflowDrafts/'+h.draftId)),tx.get(convRef),tx.get(convRef.collection('messages').limit(101)),tx.get(db.collection('users').select('phone','mobile','status','role').limit(1001)),tx.get(db.doc('whatsappLinearWorkflowStops/'+p.conversationId)),tx.get(db.doc('whatsappAdStops/'+p.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+p.conversationId))
 ]);
 const v=version.data(),d=draft.data(),def=readLinearDefinition(d?.definition);
 const rec=requirePrivateOwnerHistoricalEvidence(p,r,receipt,keyword,confirm,accepted,scope,now);
 if(!v||v.schema!==1||!same(v.scope,scope)||v.version!==h.version||v.epoch!==h.epoch||v.actorUid!==actorUid||v.draftId!==h.draftId||v.draftRevision!==h.draftRevision||v.serviceReplyReviewed!==true||v.executionEnabled!==false||!def||def.requireConsent||d?.status!=='draft'||d?.executionEnabled!==false||d.revision!==v.draftRevision||d.fingerprint!==v.fingerprint||hash(def)!==v.fingerprint||hash(readLinearDefinition(v.definition))!==v.fingerprint)return fail('Published original saved workflow changed or requires consent.');
 const ownerProof=await requirePrivateOwnerReviewSource({actorUid,scope,now,auth,user,pSnap,rSnap,p,r,receipt,rec,conv,history,staff,stop1,stop2,stop3});
 const proof={schema:2,scope,...ownerProof,version:h.version,epoch:h.epoch,versionId:h.versionId,draftId:h.draftId,draftRevision:h.draftRevision,fingerprint:v.fingerprint};
 return {proof,proofDigest:hash(proof),last4:p.recipient.slice(-4),definition:def};
}
/** Recheck exact immutable historical proof and current profile at runtime.
 * Auth is rechecked before provider claim, not inferred from a prior capture. */
export async function linearOwnerProofCurrent(db:Firestore,tx:Transaction,a:Row,actorSnap:DocumentSnapshot,scope:LinearScope,recipient:string,auth?:AuthReader){
 if(!a||a.schema!==2||a.mode!=='single_verified_owner_keyword_pilot_v1'||a.ownerUid!==actorSnap.id||!role(actorSnap.data())||a.ownerRevision!==rev(actorSnap)||a.recipientHash!==sha(recipient)||!same(a.scope,scope)||!hex(a.providerProofDigest)||!hex(a.pilotRevision)||!hex(a.paymentRevision)||!hex(a.receiptRevision)||typeof a.receiptReference!=='string'||!/^wwt_[a-f0-9]{30}$/.test(a.receiptReference)||!hex(a.ownerCaptureEventDigest)||!hex(a.acceptedPayNowHash))return false;
 const keys=['schema','scope','ownerUid','ownerRevision','recipientHash','pilotRevision','paymentRevision','receiptRevision','receiptReference','ownerCaptureEventDigest','acceptedPayNowHash','payMessageId','payMessageRevision','sourceMessageId','sourceMessageRevision','sourceAtMs','version','epoch','versionId','draftId','draftRevision','fingerprint'];
 const projection=Object.fromEntries(keys.map(k=>[k,a[k]]));if(hash(projection)!==a.providerProofDigest||!hex(a.payMessageId)||!hex(a.payMessageRevision)||!hex(a.sourceMessageId)||!hex(a.sourceMessageRevision)||!hex(a.activationReceiptId)||!hex(a.activationReviewId)||!positive(a.enabledAtMs)||!positive(a.expiresAtMs))return false;
 const cid=sha(scope.phoneNumberId+':'+recipient),msgBase='whatsappConversations/'+cid+'/messages/';
 const [p,r,receipt,payMessage,source,staff,activationReceipt,activationReview]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(payPath)),tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+a.receiptReference)),tx.get(db.doc(msgBase+a.payMessageId)),tx.get(db.doc(msgBase+a.sourceMessageId)),tx.get(db.collection('users').select('phone','mobile','status','role').limit(1001)),tx.get(db.doc(receipts+'/'+a.activationReceiptId)),tx.get(db.doc(reviews+'/'+a.activationReviewId))]);
 const ar=activationReceipt.data(),av=activationReview.data();if(!ar||ar.kind!=='owner_keyword_activation_commit'||ar.actorUid!==a.ownerUid||!same(ar.scope,scope)||ar.version!==a.version||ar.epoch!==a.epoch||ar.proofDigest!==a.providerProofDigest||ar.activationExpiresAtMs!==a.expiresAtMs||ar.result?.state!=='armed'||ar.result?.runtimeReleaseEnabled!==true||ar.result?.executionScope!=='one_verified_owner'||!av||av.actorUid!==a.ownerUid||!same(av.scope,scope)||av.version!==a.version||av.epoch!==a.epoch||av.proofDigest!==a.providerProofDigest||av.usedAtMs!==a.enabledAtMs)return false;
 return privateOwnerIdentityCurrent({a,actorSnap,scope,recipient,auth,p,r,receipt,payMessage,source,staff});
}
async function manageCore(db:Firestore,actorUid:string,scope:LinearScope,input:Row,auth:AuthReader,clock:()=>number,allowArm:boolean){
 if(!uid(actorUid)||!scopeOk(scope))return fail('Exact Super Admin and configured line required.');
 const action=input?.action,keys=action==='status'?['action']:action==='review'?['action','requestId','expectedVersion']:action==='commit'?['action','requestId','expectedVersion','reviewToken','confirmed']:['action','requestId','expectedVersion'];
 if(!['status','review','commit','pause'].includes(action)||!exact(input,keys)||action!=='status'&&(!uuid(input.requestId)||!positive(input.expectedVersion))||action==='commit'&&(!hex(input.reviewToken)||input.confirmed!==true))throw new HttpsError('invalid-argument','Invalid owner keyword test request.');
 const actor=db.doc('users/'+actorUid),activation=db.doc(activations+'/'+scopeKey(scope)),head=db.doc(heads+'/'+scopeKey(scope));
 return db.runTransaction(async tx=>{
  const now=clock();if(!positive(now))return fail('Invalid review time.');
  const [u,a,h]=await Promise.all([tx.get(actor),tx.get(activation),tx.get(head)]),old=a.data();
  if(!role(u.data()))throw new HttpsError('permission-denied','Only active Super Admin may manage this pilot.');
  if(action==='status'){const hd=h.data(),matches=!!old&&old.ownerUid===actorUid&&old.version===hd?.version&&old.epoch===hd?.epoch&&hd?.state==='published_configuration';return {state:matches&&old.enabled===true&&old.expiresAtMs>now?(allowArm?'armed':'staged_off'):matches&&old.enabled===false?'paused':matches?'expired_or_review':'not_armed',version:hd?.version??0,runtimeReleaseEnabled:allowArm,executionScope:'one_verified_owner',expiresAtMs:matches?old.expiresAtMs??null:null,ownerPhoneLast4:matches?old.ownerPhoneLast4??null:null};}
  const request=db.doc(receipts+'/'+hash([actorUid,scopeKey(scope),input.requestId])),existing=await tx.get(request),bodyHash=hash(input);
  if(existing.exists){if(existing.data()?.bodyHash!==bodyHash)return fail('Request conflict.');return {...existing.data()!.result,replayed:true};}
  if(h.data()?.version!==input.expectedVersion)return fail('Published workflow version changed.');
  if(action==='pause'){
   if(!old||old.schema!==2||old.ownerUid!==actorUid||old.version!==input.expectedVersion||old.enabled!==true)return fail('No exact armed owner pilot to pause.');
   const result={state:'paused',version:old.version,runtimeReleaseEnabled:allowArm,executionScope:'one_verified_owner',expiresAtMs:old.expiresAtMs,ownerPhoneLast4:old.ownerPhoneLast4};
   tx.update(activation,{enabled:false,pausedAt:stamp(),pausedBy:actorUid});tx.create(request,{bodyHash,result,createdAt:stamp()});return result;
  }
  if(!allowArm)return fail('Owner keyword runtime release is disabled.');
  if(old&&old.version===input.expectedVersion)return fail('This workflow version has already been armed; publish a new reviewed version for another test.');
  const p=await readProof(db,tx,actorUid,scope,now,auth);
  if(p.proof.version!==input.expectedVersion)return fail('Published workflow version changed.');
  let result:Row;
  if(action==='review'){
   const token=randomBytes(32).toString('hex');tx.create(db.doc(reviews+'/'+hash(token)),{schema:1,actorUid,scope,proofDigest:p.proofDigest,version:p.proof.version,epoch:p.proof.epoch,expiresAtMs:now+reviewTtl,createdAt:stamp()});
   result={state:'review',version:p.proof.version,reviewToken:token,expiresAtMs:now+reviewTtl,runtimeReleaseEnabled:allowArm,executionScope:'one_verified_owner',ownerPhoneLast4:p.last4,definition:p.definition};
  }else{
   const reviewRef=db.doc(reviews+'/'+hash(input.reviewToken)),r=(await tx.get(reviewRef)).data();
   if(!r||r.actorUid!==actorUid||!same(r.scope,scope)||r.proofDigest!==p.proofDigest||r.version!==p.proof.version||r.epoch!==p.proof.epoch||r.expiresAtMs<now||r.usedAtMs)return fail('Exact owner test review changed or expired.');
   tx.set(activation,{...p.proof,mode:'single_verified_owner_keyword_pilot_v1',enabled:true,providerProofDigest:p.proofDigest,ownerPhoneLast4:p.last4,enabledAtMs:now,expiresAtMs:now+ttl,activationReceiptId:request.id,activationReviewId:reviewRef.id,createdAt:stamp()});tx.update(reviewRef,{usedAtMs:now});
   result={state:'armed',version:p.proof.version,expiresAtMs:now+ttl,runtimeReleaseEnabled:allowArm,executionScope:'one_verified_owner',ownerPhoneLast4:p.last4};
  }
  tx.create(request,{bodyHash,result,createdAt:stamp(),...(action==='commit'?{kind:'owner_keyword_activation_commit',actorUid,scope,version:p.proof.version,epoch:p.proof.epoch,proofDigest:p.proofDigest,activationExpiresAtMs:now+ttl}:{kind:'owner_keyword_activation_review',actorUid,scope})});return result;
 });
}
export const manageWhatsAppLinearOwnerPilot=onCall({region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',secrets:[PHONE]},async r=>{
 if(!r.auth?.uid)throw new HttpsError('unauthenticated','Sign in first.');
 return manageCore(getFirestore(),r.auth.uid,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:PHONE.value().trim()},r.data,getAuth(),Date.now,LINEAR_OWNER_KEYWORD_LIVE_RELEASE);
});
export function linearOwnerPilotEmulatorHarness(db:Firestore){
 const project='demo-wa-linear-owner-pilot',name='linear-owner-pilot-test',app=getApps().find(x=>x.name===name&&x.options.projectId===project);
 if(!app||getFirestore(app)!==db||process.env.GCLOUD_PROJECT!==project||process.env.FIRESTORE_EMULATOR_HOST!=='127.0.0.1:18565'||process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:18965')return fail('Isolated owner pilot emulator only.');
 return (actorUid:string,scope:LinearScope,input:Row,clock:()=>number,allowArm=true)=>manageCore(db,actorUid,scope,input,getAuth(getApp(name)),clock,allowArm);
}
