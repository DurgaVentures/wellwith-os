/** Reuses one immutable verified INR1 owner pilot as identity evidence,
 * not a new payment or marketing consent. No provider or payment requests. */
import {createHash,randomBytes} from 'node:crypto';
import {getApps,getApp} from 'firebase-admin/app';
import {getAuth,type Auth} from 'firebase-admin/auth';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {defineSecret} from 'firebase-functions/params';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
import {readLinearDefinition} from './linearWorkflowRuntimeRehearsal.js';
import type {LinearScope} from './linearWorkflowRuntime.js';
import {LINEAR_OWNER_KEYWORD_LIVE_RELEASE} from './linearKeywordRelease.js';
export {LINEAR_OWNER_PILOT_ACTIVATION_ENABLED} from './linearKeywordRelease.js';
const PHONE=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const pilotPath='whatsappOwnerVerificationPilot/one-live-inr-v1',payPath='whatsappOwnerPaymentVerifications/one-live-inr-v1';
const heads='whatsappLinearWorkflowHeads',versions='whatsappLinearWorkflowVersions',activations='whatsappLinearWorkflowActivations',reviews='whatsappLinearOwnerPilotReviews',receipts='whatsappLinearOwnerPilotReceipts';
const ttl=15*60000,reviewTtl=5*60000,sourceTtl=10*60000;
type Row=Record<string,any>;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex'),hash=(s:unknown)=>sha(JSON.stringify(s));
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uid=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const uuid=(s:unknown):s is string=>typeof s==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(s);
const id=(s:unknown):s is string=>typeof s==='string'&&/^[1-9]\d{0,39}$/.test(s);
const phone=(s:unknown):s is string=>typeof s==='string'&&/^91[6-9]\d{9}$/.test(s);
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(s);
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
const absent=(v:unknown)=>v===undefined||v===null||typeof v==='string'&&!v.trim();
const stop=(s:unknown)=>typeof s==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(s.trim().toLowerCase());
const mobile=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let p=x.replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(p.length===11&&p.startsWith('0'))p=p.slice(1);return /^[6-9]\d{9}$/.test(p)?'91'+p:'';};
type AuthReader=Pick<Auth,'getUser'|'getUserByPhoneNumber'>;
/** Fresh current Authentication + staff identity; no raw phone returned. */
export async function currentLinearOwnerAuth(auth:AuthReader,actorUid:string,recipient:string){
 if(!uid(actorUid)||!phone(recipient))return false;
 try{
  const a=await auth.getUser(actorUid);
  if(a.uid!==actorUid||a.disabled||!absent(a.phoneNumber)&&a.phoneNumber!=='+'+recipient||a.providerData.some(x=>!absent(x.phoneNumber)&&x.phoneNumber!=='+'+recipient))return false;
  let linked;try{linked=await auth.getUserByPhoneNumber('+'+recipient);}catch(e){if((e as {code?:string})?.code!=='auth/user-not-found')return false;}
  return !(linked&&(linked.uid!==actorUid||linked.disabled))&&!(a.phoneNumber==='+'+recipient&&linked?.uid!==actorUid);
 }catch{return false;}
}
function ownerSource(m:Row|undefined,id:string,at:number,p:Row){
 return !!m&&m.direction==='inbound'&&m.waId===p.recipient&&m.phoneNumberId===p.phoneNumberId&&m.ownerPaymentPilotEvidenceId===id&&wamid(m.wamid)&&sha(p.phoneNumberId+':'+m.wamid)===id&&m.messageAt instanceof Timestamp&&m.messageAt.toMillis()===at;
}
async function readProof(db:Firestore,tx:Transaction,actorUid:string,scope:LinearScope,now:number,auth:AuthReader){
 const user=await tx.get(db.doc('users/'+actorUid));if(!role(user.data()))throw new HttpsError('permission-denied','Only the verified active Super Admin may arm this test.');
 const [pSnap,rSnap,hSnap]=await Promise.all([tx.get(db.doc(pilotPath)),tx.get(db.doc(payPath)),tx.get(db.doc(heads+'/'+scopeKey(scope)))]),p=pSnap.data(),r=rSnap.data(),h=hSnap.data();
 if(!p||!r||p.schema!==1||p.state!=='pay_sent'||p.actorUid!==actorUid||p.targetUid!==actorUid||p.actorRevision!==p.targetRevision||!hex(p.actorRevision)||typeof p.nonce!=='string'||!/^[a-f0-9]{32}$/.test(p.nonce)||p.accountId!==scope.accountId||p.phoneNumberId!==scope.phoneNumberId||!phone(p.recipient)||p.conversationId!==sha(scope.phoneNumberId+':'+p.recipient)||!hex(p.keywordMessageId)||!hex(p.confirmMessageId)||!wamid(p.confirmWamid)||!hex(p.payWamidHash)||!positive(p.keywordAtMs)||!positive(p.confirmAtMs)||p.keywordAtMs>p.confirmAtMs)return fail('Exact verified owner WhatsApp test identity is unavailable.');
 if(r.schema!==1||r.kind!=='owner_live_payment_verification'||r.state!=='verified_capture'||r.uid!==actorUid||r.ownerRevision!==p.actorRevision||r.pilotNonce!==p.nonce||typeof r.reference!=='string'||!/^wwt_[a-f0-9]{30}$/.test(r.reference)||p.reference!==r.reference||r.receiptId!==r.reference||r.notSale!==true||r.currency!=='INR'||r.amountPaise!==100||!hex(r.keyBindingDigest)||!hex(r.reviewToken))return fail('Immutable verified owner test receipt is unavailable.');
 if(!h||h.schema!==1||h.state!=='published_configuration'||!same(h.scope,scope)||!positive(h.version)||!positive(h.epoch)||h.versionId!==vId(scope,h.version)||!uuid(h.draftId)||!positive(h.draftRevision))return fail('Publish the exact original saved keyword configuration first.');
 const msgBase='whatsappConversations/'+p.conversationId+'/messages/',convRef=db.doc('whatsappConversations/'+p.conversationId);
 const [receipt,keyword,confirm,accepted,version,draft,conv,history,staff,stop1,stop2,stop3]=await Promise.all([
  tx.get(db.doc('whatsappOwnerPaymentVerificationReceipts/'+r.reference)),tx.get(db.doc(msgBase+p.keywordMessageId)),tx.get(db.doc(msgBase+p.confirmMessageId)),tx.get(db.doc(msgBase+sha(scope.phoneNumberId+':'+p.confirmWamid))),tx.get(db.doc(versions+'/'+h.versionId)),tx.get(db.doc('whatsappWorkflowDrafts/'+h.draftId)),tx.get(convRef),tx.get(convRef.collection('messages').limit(101)),tx.get(db.collection('users').select('phone','mobile','status','role').limit(1001)),tx.get(db.doc('whatsappLinearWorkflowStops/'+p.conversationId)),tx.get(db.doc('whatsappAdStops/'+p.conversationId)),tx.get(db.doc('whatsappInvoiceStops/'+p.conversationId))
 ]);
 const rec=receipt.data(),e=r.expected,v=version.data(),d=draft.data(),c=conv.data(),k=keyword.data(),cf=confirm.data(),out=accepted.data(),def=readLinearDefinition(d?.definition);
 if(!rec||rec.schema!==1||rec.kind!=='owner_live_payment_verification'||rec.source!=='verified_razorpay_owner_inr1'||rec.reference!==r.reference||rec.notSale!==true||rec.currency!=='INR'||rec.amountPaise!==100||rec.linkId!==r.linkId||rec.linkId!==e?.linkId||e.reference!==r.reference||e.totalPaise!==100||!positive(e.createdAtMs)||!positive(e.expiresAtMs)||e.expiresAtMs<=e.createdAtMs||!positive(rec.capturedAtMs)||rec.capturedAtMs<e.createdAtMs-60000||rec.capturedAtMs>e.expiresAtMs||rec.capturedAtMs>now||!hex(rec.eventDigest)||!/^plink_[A-Za-z0-9]{1,80}$/.test(rec.linkId)||!/^pay_[A-Za-z0-9]{1,80}$/.test(rec.paymentId)||!/^order_[A-Za-z0-9]{1,80}$/.test(rec.gatewayOrderId)||!['upi','card','netbanking','wallet'].includes(rec.method))return fail('Immutable owner capture evidence requires review.');
 if(!ownerSource(k,p.keywordMessageId,p.keywordAtMs,p)||k?.type!=='text'||k.content?.text!=='WW OWNER INR1 TEST '+p.nonce||!ownerSource(cf,p.confirmMessageId,p.confirmAtMs,p)||cf?.type!=='interactive'||cf.content?.replyId!=='ww_owner_inr1_confirm_'+p.nonce||!out||out.direction!=='outbound'||out.phoneNumberId!==scope.phoneNumberId||out.waId!==p.recipient||out.wamid!==p.confirmWamid||out.ownerPaymentPilotEvidenceId!==accepted.id||out.type!=='interactive'||!(out.messageAt instanceof Timestamp)||out.messageAt.toMillis()<p.keywordAtMs||out.messageAt.toMillis()>p.confirmAtMs+999)return fail('Signed owner keyword and confirmation context need review.');
 if(!v||v.schema!==1||!same(v.scope,scope)||v.version!==h.version||v.epoch!==h.epoch||v.actorUid!==actorUid||v.draftId!==h.draftId||v.draftRevision!==h.draftRevision||v.serviceReplyReviewed!==true||v.executionEnabled!==false||!def||def.requireConsent||d?.status!=='draft'||d?.executionEnabled!==false||d.revision!==v.draftRevision||d.fingerprint!==v.fingerprint||hash(def)!==v.fingerprint||hash(readLinearDefinition(v.definition))!==v.fingerprint)return fail('Published original saved workflow changed or requires consent.');
 if(staff.size>1000||staff.docs.some(x=>x.id!==actorUid&&[mobile(x.data().phone),mobile(x.data().mobile)].includes(p.recipient)))return fail('Owner recipient identity is ambiguous.');
 const profile=user.data()!;
 if(!absent(profile.phone)&&mobile(profile.phone)!==p.recipient||!absent(profile.mobile)&&mobile(profile.mobile)!==p.recipient||!await currentLinearOwnerAuth(auth,actorUid,p.recipient))return fail('Current Super Admin Authentication or phone no longer matches.');
 if(stop1.exists||stop2.exists||stop3.exists||!c||c.waId!==p.recipient||c.phoneNumberId!==scope.phoneNumberId||c.ctwaTracked===true||!(c.lastInboundAt instanceof Timestamp)||history.size>100)return fail('Owner conversation STOP/history or routing needs review.');
 // Complete bounded history, no orderBy omission of malformed legacy dates.
 if(history.docs.some(x=>!['inbound','outbound'].includes(x.data().direction)))return fail('Owner conversation direction needs review.');
 const payMessages=history.docs.filter(x=>{const m=x.data();return m.direction==='outbound'&&wamid(m.wamid)&&sha(m.wamid)===p.payWamidHash;});
 if(payMessages.length!==1)return fail('Exact accepted owner Pay Now context is missing.');
 const payMessage=payMessages[0],pm=payMessage.data();if(pm.phoneNumberId!==scope.phoneNumberId||pm.waId!==p.recipient||payMessage.id!==sha(scope.phoneNumberId+':'+pm.wamid)||pm.ownerPaymentPilotEvidenceId!==payMessage.id||pm.type!=='interactive'||!['sent','delivered','read'].includes(pm.status)||!(pm.messageAt instanceof Timestamp)||pm.messageAt.toMillis()<p.confirmAtMs||pm.messageAt.toMillis()>rec.capturedAtMs+999)return fail('Accepted owner Pay Now source needs review.');
 const incoming=history.docs.filter(x=>x.data().direction==='inbound');
 if(incoming.some(x=>{const m=x.data();return !(m.messageAt instanceof Timestamp)||m.phoneNumberId!==scope.phoneNumberId||m.waId!==p.recipient||!wamid(m.wamid)||sha(scope.phoneNumberId+':'+m.wamid)!==x.id||m.type==='text'&&(typeof m.content?.text!=='string'||stop(m.content.text));}))return fail('Owner conversation evidence or STOP needs review.');
 const last=c.lastInboundAt.toMillis(),latest=incoming.filter(x=>x.data().messageAt.toMillis()===last);
 if(latest.length!==1||incoming.some(x=>x.data().messageAt.toMillis()>last)||last>now||last<rec.capturedAtMs||now-last>sourceTtl)return fail('Send a fresh ordinary WhatsApp message from the verified owner phone before review.');
 const source=latest[0],sm=source.data();if(sm.adInquiryEvidenceId||sm.ownerPaymentPilotEvidenceId||sm.type!=='text'||typeof sm.content?.text!=='string'||!sm.content.text.trim()||stop(sm.content.text))return fail('A fresh ordinary signed owner message is required.');
 const proof={schema:2,scope,ownerUid:actorUid,ownerRevision:rev(user),recipientHash:sha(p.recipient),pilotRevision:rev(pSnap),paymentRevision:rev(rSnap),receiptRevision:rev(receipt),receiptReference:r.reference,ownerCaptureEventDigest:rec.eventDigest,acceptedPayNowHash:p.payWamidHash,payMessageId:payMessage.id,payMessageRevision:rev(payMessage),sourceMessageId:source.id,sourceMessageRevision:rev(source),sourceAtMs:last,version:h.version,epoch:h.epoch,versionId:h.versionId,draftId:h.draftId,draftRevision:h.draftRevision,fingerprint:v.fingerprint};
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
 if(rev(p)!==a.pilotRevision||rev(r)!==a.paymentRevision||rev(receipt)!==a.receiptRevision||p.data()?.state!=='pay_sent'||p.data()?.actorUid!==a.ownerUid||p.data()?.recipient!==recipient||!same(p.data(),scope)||r.data()?.state!=='verified_capture'||r.data()?.uid!==a.ownerUid||r.data()?.reference!==a.receiptReference||receipt.data()?.eventDigest!==a.ownerCaptureEventDigest||p.data()?.payWamidHash!==a.acceptedPayNowHash||rev(payMessage)!==a.payMessageRevision||rev(source)!==a.sourceMessageRevision||staff.size>1000||staff.docs.some(x=>x.id!==a.ownerUid&&[mobile(x.data().phone),mobile(x.data().mobile)].includes(recipient)))return false;
 const profile=actorSnap.data()!;
 if(!absent(profile.phone)&&mobile(profile.phone)!==recipient||!absent(profile.mobile)&&mobile(profile.mobile)!==recipient)return false;
 return auth?currentLinearOwnerAuth(auth,a.ownerUid,recipient):true;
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
