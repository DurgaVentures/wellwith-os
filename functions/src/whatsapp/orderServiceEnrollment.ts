import {createHash,randomBytes} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {defineSecret} from 'firebase-functions/params';
import {callableCors} from '../config/cors.js';
import {ORDER_ENROLLMENT_RUNTIME_ENABLED,ORDER_ONLY_PERMISSION_TEXT,challengeHash,rehearseVerifiedOrderEnrollment,type Challenge} from './orderEnrollmentChallengePlan.js';
import {validStorePreference,parseStoreChoices,preferenceMobileHash,STORE_COMMUNICATION_COLLECTION} from '../customerStore/communicationPreferenceModel.js';
import {WHATSAPP_BUSINESS_ACCOUNT_ID} from './templateSync.js';
const runtime='wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',lineSecret=defineSecret('WHATSAPP_PHONE_NUMBER_ID');
const hash=(s:string)=>createHash('sha256').update(s).digest('hex'),digest=(s:unknown)=>hash(JSON.stringify(s));
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s)&&!/^__.*__$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const numberId=(s:unknown):s is string=>typeof s==='string'&&/^[1-9]\d{4,31}$/.test(s);
const nonceOk=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{22}$/.test(s);
const waOk=(s:unknown):s is string=>typeof s==='string'&&/^91[6-9]\d{9}$/.test(s);
const mobile=(v:unknown)=>typeof v==='string'&&/^[+0-9 ()-]+$/.test(v)&&/^[6-9]\d{9}$/.test(v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''))?v.replace(/\D/g,'').replace(/^91(?=\d{10}$)/,'').replace(/^0(?=\d{10}$)/,''):'';
const mobileHash=(wa:string)=>hash('wa-order-number-v1\0'+wa);
const rev=(s:DocumentSnapshot)=>s.updateTime?s.updateTime.seconds+':'+s.updateTime.nanoseconds:'none';
const int=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0;
const stopped=(v:string)=>['stop','unsubscribe','stop all','stop messages','stop orders','stop order updates'].includes(v.trim().toLowerCase());
const prefix=ORDER_ONLY_PERMISSION_TEXT+' Code: ';
// Reserved exact consent namespace is not an ordinary incoming enquiry, even if its challenge is stale or already consumed.
export function isOrderServicePermissionInbound(message:Record<string,any>){const text=message.type==='text'&&typeof message.text?.body==='string'?message.text.body:'';return text.startsWith(prefix)&&nonceOk(text.slice(prefix.length));}
export function isOrderServiceSpecificWithdrawal(message:Record<string,any>){const text=message.type==='text'&&typeof message.text?.body==='string'?message.text.body:'';return ['stop orders','stop order updates'].includes(text.trim().toLowerCase());}
const base='whatsappOrderServiceRuntime/enrollment';
type Scope={accountId:string;phoneNumberId:string};
type Request={auth?:{uid?:unknown;token?:Record<string,unknown>};data?:unknown};
type Event={accountId:unknown;phoneNumberId:string;waId:string;messageId:string;conversationId:string;message:Record<string,any>;now:number};
const scopeValid=(s:Scope)=>s.accountId===WHATSAPP_BUSINESS_ACCOUNT_ID&&numberId(s.phoneNumberId);
function gateValid(g:any,s:Scope,now:number){return scopeValid(s)&&g?.schema===1&&g.intakeEnabled===true&&g.accountId===s.accountId&&g.phoneNumberId===s.phoneNumberId&&int(g.version)&&int(g.enabledAtMs)&&g.enabledAtMs<=now;}
function currentEpoch(f:DocumentSnapshot,customerId:string){const d=f.data();if(!f.exists)return 1;if(d?.schema!==1||d.customerId!==customerId||!int(d.epoch)||d.epoch>=Number.MAX_SAFE_INTEGER||!['active','revoked'].includes(d.status))return null;return Number(d.epoch);}
const refs=(db:Firestore,customerId:string,conversationId:string)=>({customer:db.doc('customers/'+customerId),credential:db.doc('customerStoreCredentials/'+customerId),preference:db.doc(STORE_COMMUNICATION_COLLECTION+'/'+customerId),epoch:db.doc('whatsappOrderIdentityEpochs/'+customerId),grant:db.doc('whatsappOrderServiceEnrollments/'+customerId),challenge:db.doc('whatsappOrderServiceChallenges/'+conversationId),claim:db.doc('whatsappOrderServiceRecipientClaims/'+conversationId),stop:db.doc('whatsappOrderServiceStops/'+conversationId),invoiceStop:db.doc('whatsappInvoiceStops/'+conversationId),adStop:db.doc('whatsappAdStops/'+conversationId),conversation:db.doc('whatsappConversations/'+conversationId)});
// This helper is server-only and never returns a customer's private record to a caller.
async function readIdentity(db:Firestore,tx:Transaction,customerId:string,wa:string,r:ReturnType<typeof refs>){
 const [c,p,pref,f,g,challenge,claim,stop,invoiceStop,adStop,directory,credentials,conversation]=await Promise.all([tx.get(r.customer),tx.get(r.credential),tx.get(r.preference),tx.get(r.epoch),tx.get(r.grant),tx.get(r.challenge),tx.get(r.claim),tx.get(r.stop),tx.get(r.invoiceStop),tx.get(r.adStop),tx.get(db.collection('customers').select('mobile','mobileNormalized','alternateMobile').limit(5001)),tx.get(db.collection('customerStoreCredentials').where('mobile','==',wa.slice(2)).limit(2)),tx.get(r.conversation)]);
 const cp=c.data(),cr=p.data(),prefs=pref.data(),n=wa.slice(2),epoch=currentEpoch(f,customerId),matches=directory.docs.filter(d=>['mobile','mobileNormalized','alternateMobile'].some(k=>mobile(d.data()[k])===n));
 const unique=directory.size<=5000&&matches.length===1&&matches[0].id===customerId&&credentials.size===1&&credentials.docs[0].id===customerId;
 const valid=cp?.status==='active'&&cp.mobileNormalized===n&&mobile(cp.mobile)===n&&cr?.customerId===customerId&&cr.enabled===true&&cr.mustChangePin===false&&cr.mobile===n&&epoch!==null&&unique&&validStorePreference(prefs,customerId)&&prefs?.mobileHash===preferenceMobileHash(n)&&parseStoreChoices(prefs?.choices)?.whatsappService===true;
 const currentStop=stop.exists||invoiceStop.exists||adStop.exists;
 return {c,p,pref,f,g,challenge,claim,conversation,epoch,valid,stopped:currentStop,customerId,wa,cp,cr};
}
async function historicalStop(tx:Transaction,conversation:DocumentSnapshot){
 if(!conversation.exists)return false;
 const messages=await tx.get(conversation.ref.collection('messages').where('direction','==','inbound').limit(1001));
 return messages.size>1000||messages.docs.some(d=>{const x=d.data();return x.type==='text'&&typeof x.content?.text==='string'&&stopped(x.content.text);});
}
/** Explicit authenticated customer action; exact signed text + nonce remains
 * required to actually grant. No provider API, no automatic outgoing message. */
export async function issueOrderServiceChallenge(db:Firestore,request:Request,scope:Scope,clock=Date.now,nonce=()=>randomBytes(16).toString('base64url')){
 const customerId=request.auth?.token?.customerId,uid=request.auth?.uid,input=request.data as any;
 if(!id(customerId)||uid!=='customer_'+customerId||request.auth?.token?.wellwithCustomer!==true)throw new HttpsError('permission-denied','Sign in to your WELLWITH Store account.');
 if(!input||!['status','issue'].includes(input.action)||Object.keys(input).sort().join(',')!==(input.action==='issue'?'action,confirmed':'action')||input.action==='issue'&&input.confirmed!==true)throw new HttpsError('invalid-argument','Choose the explicit order-only WhatsApp permission.');
 const code=input.action==='issue'?nonce():'';if(input.action==='issue'&&!nonceOk(code))throw new HttpsError('internal','Could not prepare a permission code.');
 return db.runTransaction(async tx=>{
  const now=clock(),[gate,credential]=await Promise.all([tx.get(db.doc(base)),tx.get(db.doc('customerStoreCredentials/'+customerId))]);
  if(!gateValid(gate.data(),scope,now))throw new HttpsError('failed-precondition','Order update enrollment is not available.');
  const wa='91'+String(credential.data()?.mobile??'');if(!waOk(wa))throw new HttpsError('failed-precondition','Verify your current registered mobile first.');
  const conversationId=hash(scope.phoneNumberId+':'+wa),r=refs(db,customerId,conversationId),x=await readIdentity(db,tx,customerId,wa,r),g=x.g.data();
  if(!x.valid)throw new HttpsError('failed-precondition','Current customer identity or communication preference requires review.');
  if(x.stopped||await historicalStop(tx,x.conversation))return {state:'withdrawn_review_required',orderMessagesEnabled:false};
  if(x.g.exists&&(g?.schema!==1||g.customerId!==customerId||g.scope!=='whatsapp_order_service'||!int(g.epoch)||!int(g.revision)||!['granted','withdrawn'].includes(g.state)||!hex(g.consentEvidenceDigest)))return {state:'identity_review_required',orderMessagesEnabled:false};
  if(g?.state==='granted'&&g.epoch===x.epoch&&x.f.data()?.status==='active'&&g.recipientHash===hash(wa)&&g.accountId===scope.accountId&&g.phoneNumberId===scope.phoneNumberId){const proof=await tx.get(db.doc('whatsappOrderServiceConsentEvidence/'+g.consentEvidenceDigest));const p=proof.data();return {state:p?.source==='signed_whatsapp_exact_text'&&p.customerId===customerId&&p.epoch===g.epoch&&p.recipientHash===g.recipientHash?'granted':'identity_review_required',orderMessagesEnabled:false};}
  if(x.claim.exists){const claim=x.claim.data();if(claim?.schema!==1||claim.customerId!==customerId||claim.accountId!==scope.accountId||claim.phoneNumberId!==scope.phoneNumberId||claim.recipientHash!==hash(wa))return {state:'identity_review_required',orderMessagesEnabled:false};}
  if(input.action==='status')return {state:'not_granted',orderMessagesEnabled:false};
  const expiresAt=now+600000,version=Number(gate.data()?.version),epoch=x.epoch!;
  const rec={schema:1,purpose:'next_prepaid_order_only',customerId,mobileHash:mobileHash(wa),nonceHash:challengeHash(code),issuedAt:now,expiresAt,epoch,consumed:false,gateVersion:version,accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,customerRevision:rev(x.c),credentialRevision:rev(x.p),preferenceRevision:rev(x.pref),epochRevision:rev(x.f)};
  // Replacing an unconsumed challenge explicitly invalidates the previous code;
  // no plaintext nonce or customer phone is stored. No grant/epoch is created yet.
  tx.set(r.challenge,rec);
  return {state:'challenge_issued',permissionText:prefix+code,expiresAtMs:expiresAt,orderMessagesEnabled:false,...(/^91[6-9]\d{9}$/.test(gate.data()?.contactMobile??'')?{contactMobile:gate.data()!.contactMobile}:{})};
 });
}
type StopPlan={kind:'stop';stopRef:DocumentSnapshot;receiptRef:DocumentSnapshot;customerId?:string;grant?:DocumentSnapshot;epoch?:DocumentSnapshot;claim?:DocumentSnapshot;event:Event;revokedEpoch?:number};
type GrantPlan={kind:'grant';challenge:DocumentSnapshot;claim:DocumentSnapshot;grant:DocumentSnapshot;epoch:DocumentSnapshot;receipt:DocumentSnapshot;record:Record<string,unknown>;grantRecord:Record<string,unknown>;claimRecord:Record<string,unknown>};
type Plan=StopPlan|GrantPlan;
/** Call only inside the verified signed webhook's first-insert transaction.
 * It performs reads only; existing invoice intake may write later in that tx.
 * Default OFF wrapper prevents any new read, consent or STOP mutation. */
export async function inspectOrderServiceInbound(db:Firestore,tx:Transaction,event:Event,scope:Scope):Promise<Plan|null>{
 const m=event.message,atMs=typeof m.timestamp==='string'&&/^\d{10}$/.test(m.timestamp)?Number(m.timestamp)*1000:NaN,text=m.type==='text'&&typeof m.text?.body==='string'?m.text.body:'';
 if(!scopeValid(scope)||event.accountId!==scope.accountId||event.phoneNumberId!==scope.phoneNumberId||!waOk(event.waId)||m.from!==event.waId||typeof m.id!=='string'||!/^wamid\.[^\s/]{1,506}$/.test(m.id)||event.messageId!==hash(scope.phoneNumberId+':'+m.id)||event.conversationId!==hash(scope.phoneNumberId+':'+event.waId)||!int(atMs)||!int(event.now)||atMs>event.now||!(stopped(text)||text.startsWith(prefix)))return null;
 const gate=await tx.get(db.doc(base)),gg=gate.data();if(!gateValid(gg,scope,event.now)||atMs<gg!.enabledAtMs)return null;
 const conv=event.conversationId;
 if(stopped(text)){
  const stopRef=db.doc('whatsappOrderServiceStops/'+conv),receiptRef=db.doc('whatsappOrderServiceStopReceipts/'+event.messageId),claimRef=db.doc('whatsappOrderServiceRecipientClaims/'+conv);
  const [stop,receipt,claim]=await Promise.all([tx.get(stopRef),tx.get(receiptRef),tx.get(claimRef)]);
  if(receipt.exists)return null;
  const p:StopPlan={kind:'stop',stopRef:stop,receiptRef:receipt,event};
  const cc=claim.data();if(claim.exists&&cc?.schema===1&&id(cc.customerId)&&cc.recipientHash===hash(event.waId)&&cc.accountId===scope.accountId&&cc.phoneNumberId===scope.phoneNumberId){
   const [grant,epoch]=await Promise.all([tx.get(db.doc('whatsappOrderServiceEnrollments/'+cc.customerId)),tx.get(db.doc('whatsappOrderIdentityEpochs/'+cc.customerId))]);const g=grant.data(),e=epoch.data();
   if(g?.schema===1&&g.state==='granted'&&g.scope==='whatsapp_order_service'&&g.accountId===scope.accountId&&g.phoneNumberId===scope.phoneNumberId&&g.customerId===cc.customerId&&g.recipientHash===cc.recipientHash&&g.epoch===cc.epoch&&g.revision===cc.revision&&e?.schema===1&&e.customerId===cc.customerId&&e.status==='active'&&e.epoch===cc.epoch&&int(e.epoch)&&e.epoch<Number.MAX_SAFE_INTEGER){p.customerId=cc.customerId;p.grant=grant;p.epoch=epoch;p.claim=claim;p.revokedEpoch=e.epoch+1;}
  }
  return p;
 }
 const code=text.slice(prefix.length);if(!nonceOk(code)||event.now-atMs>600000)return null;
 const challenge=await tx.get(db.doc('whatsappOrderServiceChallenges/'+conv)),ch=challenge.data();
 if(!ch||!id(ch.customerId)||ch.schema!==1||ch.gateVersion!==gg!.version||ch.accountId!==scope.accountId||ch.phoneNumberId!==scope.phoneNumberId||ch.nonceHash!==challengeHash(code))return null;
 const r=refs(db,ch.customerId,conv),x=await readIdentity(db,tx,ch.customerId,event.waId,r),prior=x.g.data();
 if(!x.valid||x.stopped||await historicalStop(tx,x.conversation)||x.challenge.data()?.nonceHash!==ch.nonceHash||x.epoch!==ch.epoch||rev(x.c)!==ch.customerRevision||rev(x.p)!==ch.credentialRevision||rev(x.pref)!==ch.preferenceRevision||rev(x.f)!==ch.epochRevision)return null;
 const priorRev=prior?.revision??0;if(x.g.exists&&(prior?.schema!==1||prior.customerId!==ch.customerId||prior.scope!=='whatsapp_order_service'||!int(prior.epoch)||!int(prior.revision)||!['granted','withdrawn'].includes(prior.state)||!hex(prior.consentEvidenceDigest)))return null;
 if(!Number.isSafeInteger(priorRev)||priorRev<0||priorRev>=Number.MAX_SAFE_INTEGER||prior?.state==='granted'&&prior?.epoch===x.epoch||x.claim.exists&&(x.claim.data()?.schema!==1||x.claim.data()?.customerId!==ch.customerId||x.claim.data()?.accountId!==scope.accountId||x.claim.data()?.phoneNumberId!==scope.phoneNumberId||x.claim.data()?.recipientHash!==hash(event.waId)))return null;
 const result=rehearseVerifiedOrderEnrollment(ch as Challenge,{signed:true,wabaId:scope.accountId,phoneNumberId:scope.phoneNumberId,sender:event.waId,messageId:event.messageId,text,eventAt:atMs,now:event.now},{customerId:ch.customerId,profileMobile:x.cp!.mobile,normalizedMobile:x.cp!.mobileNormalized,credentialMobile:x.cr!.mobile,active:true,credentialEnabled:true,mustChangePin:false,epoch:x.epoch!,uniqueClaim:true,serviceDeclined:false,stopped:false},{wabaId:scope.accountId,phoneNumberId:scope.phoneNumberId});
 if(!result)return null;
 const consentId=digest(['wa-order-service-consent-v1',scope.accountId,scope.phoneNumberId,ch.customerId,ch.epoch,event.messageId,ch.nonceHash]),receipt=await tx.get(db.doc('whatsappOrderServiceConsentEvidence/'+consentId));
 if(receipt.exists)return null;
 const common={customerId:ch.customerId,recipientHash:hash(event.waId),accountId:scope.accountId,phoneNumberId:scope.phoneNumberId,epoch:x.epoch!,scope:'whatsapp_order_service',grantedAtMs:atMs};
 return {kind:'grant',challenge:x.challenge,claim:x.claim,grant:x.g,epoch:x.f,receipt,record:{schema:1,...common,source:'signed_whatsapp_exact_text',wording:ORDER_ONLY_PERMISSION_TEXT,messageId:event.messageId,challengeHash:ch.nonceHash},grantRecord:{schema:1,...common,state:'granted',revision:priorRev+1,consentEvidenceDigest:consentId},claimRecord:{schema:1,...common,revision:priorRev+1,consentEvidenceDigest:consentId}};
}
export async function inspectReleasedOrderServiceInbound(db:Firestore,tx:Transaction,event:Event,scope:Scope){
 if(!ORDER_ENROLLMENT_RUNTIME_ENABLED)return null;
 return inspectOrderServiceInbound(db,tx,event,scope);
}
/** Returns only a private receipt document ID to mark the exact stored inbound.
 * STOP tombstones are never erased; active grant/epoch are revoked only if the
 * exact prior recipient claim still binds the customer. No send, no customer edit. */
export function writeOrderServiceInbound(tx:Transaction,p:Plan){
 const stamp=FieldValue.serverTimestamp();
 if(p.kind==='stop'){
  const row={schema:1,source:'signed-whatsapp-webhook',messageId:p.event.messageId,conversationId:p.event.conversationId,recipientHash:hash(p.event.waId),atMs:Number(p.event.message.timestamp)*1000,createdAt:stamp};
  if(!p.stopRef.exists)tx.create(p.stopRef.ref,row);tx.create(p.receiptRef.ref,row);
  if(p.grant&&p.epoch&&p.claim&&p.revokedEpoch){tx.update(p.grant.ref,{state:'withdrawn',withdrawnAt:stamp});tx.update(p.epoch.ref,{status:'revoked',epoch:p.revokedEpoch,revokedAt:stamp,revocationReason:'whatsapp_order_stop'});tx.update(p.claim.ref,{withdrawnAt:stamp});}
  return null;
 }
 tx.update(p.challenge.ref,{consumed:true,consumedAt:stamp});tx.create(p.receipt.ref,{...p.record,createdAt:stamp});tx.set(p.grant.ref,{...p.grantRecord,updatedAt:stamp});tx.set(p.claim.ref,{...p.claimRecord,updatedAt:stamp});tx.set(p.epoch.ref,{schema:1,customerId:p.grantRecord.customerId,status:'active',epoch:p.grantRecord.epoch,updatedAt:stamp},{merge:true});
 return p.receipt.id;
}
export const manageCustomerStoreOrderServiceEnrollment=onCall({cors:callableCors,region:'asia-south1',serviceAccount:runtime,secrets:[lineSecret]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to your WELLWITH Store account.');
 const customerId=req.auth.token.customerId;if(!id(customerId)||req.auth.token.wellwithCustomer!==true||req.auth.uid!=='customer_'+customerId)throw new HttpsError('permission-denied','Sign in to your WELLWITH Store account.');
 if(!ORDER_ENROLLMENT_RUNTIME_ENABLED)throw new HttpsError('failed-precondition','Order update enrollment is not available.');
 return issueOrderServiceChallenge(getFirestore(),req,{accountId:WHATSAPP_BUSINESS_ACCOUNT_ID,phoneNumberId:lineSecret.value().trim()});
});
