/** Internal common verified private-owner evidence boundary. No callable,
 * sender, framework registration, provider network or data writes. Linear
 * activation retains its existing publication-specific proof and receipts. */
import {createHash} from 'node:crypto';
import type {Auth} from 'firebase-admin/auth';
import {Timestamp,type DocumentSnapshot,type QuerySnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
export type PrivateOwnerScope={accountId:string;phoneNumberId:string};
type Row=Record<string,any>;
const sourceTtl=10*60000;
const sha=(s:string)=>createHash('sha256').update(s).digest('hex');
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uid=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const phone=(s:unknown):s is string=>typeof s==='string'&&/^91[6-9]\d{9}$/.test(s);
const wamid=(s:unknown):s is string=>typeof s==='string'&&/^wamid\.[A-Za-z0-9._=+-]{1,500}$/.test(s);
const positive=(s:unknown):s is number=>typeof s==='number'&&Number.isSafeInteger(s)&&s>0;
const role=(r:Row|undefined)=>r?.status==='active'&&r.role==='super_admin';
const same=(a:Row|undefined,b:PrivateOwnerScope)=>a?.accountId===b.accountId&&a?.phoneNumberId===b.phoneNumberId;
const fail=(s:string):never=>{throw new HttpsError('failed-precondition',s);};
const rev=(s:DocumentSnapshot)=>s.updateTime?sha(s.id+':'+s.updateTime.seconds+':'+s.updateTime.nanoseconds):'';
const absent=(v:unknown)=>v===undefined||v===null||typeof v==='string'&&!v.trim();
const stop=(s:unknown)=>typeof s==='string'&&['stop','unsubscribe','stop messages','stop invoices','stop all'].includes(s.trim().toLowerCase());
const mobile=(x:unknown)=>{if(typeof x!=='string'||!/^[+0-9 ()-]+$/.test(x.trim()))return '';let p=x.replace(/\D/g,'');if(p.length===12&&p.startsWith('91'))p=p.slice(2);if(p.length===11&&p.startsWith('0'))p=p.slice(1);return /^[6-9]\d{9}$/.test(p)?'91'+p:'';};
export type PrivateOwnerAuthReader=Pick<Auth,'getUser'|'getUserByPhoneNumber'>;
/** Fresh current Authentication + staff identity; no raw phone returned. */
export async function currentPrivateOwnerAuth(auth:PrivateOwnerAuthReader,actorUid:string,recipient:string){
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

/** Exact historical singleton basis: never treat a captured payment as a
 * general recipient permission or marketing consent. */
export function requirePrivateOwnerBasis(actorUid:string,scope:PrivateOwnerScope,p:Row|undefined,r:Row|undefined){
 if(!p||!r||p.schema!==1||p.state!=='pay_sent'||p.actorUid!==actorUid||p.targetUid!==actorUid||p.actorRevision!==p.targetRevision||!hex(p.actorRevision)||typeof p.nonce!=='string'||!/^[a-f0-9]{32}$/.test(p.nonce)||p.accountId!==scope.accountId||p.phoneNumberId!==scope.phoneNumberId||!phone(p.recipient)||p.conversationId!==sha(scope.phoneNumberId+':'+p.recipient)||!hex(p.keywordMessageId)||!hex(p.confirmMessageId)||!wamid(p.confirmWamid)||!hex(p.payWamidHash)||!positive(p.keywordAtMs)||!positive(p.confirmAtMs)||p.keywordAtMs>p.confirmAtMs)return fail('Exact verified owner WhatsApp test identity is unavailable.');
 if(r.schema!==1||r.kind!=='owner_live_payment_verification'||r.state!=='verified_capture'||r.uid!==actorUid||r.ownerRevision!==p.actorRevision||r.pilotNonce!==p.nonce||typeof r.reference!=='string'||!/^wwt_[a-f0-9]{30}$/.test(r.reference)||p.reference!==r.reference||r.receiptId!==r.reference||r.notSale!==true||r.currency!=='INR'||r.amountPaise!==100||!hex(r.keyBindingDigest)||!hex(r.reviewToken))return fail('Immutable verified owner test receipt is unavailable.');
 return {p,r};
}
export function requirePrivateOwnerHistoricalEvidence(p:Row,r:Row,receipt:DocumentSnapshot,keyword:DocumentSnapshot,confirm:DocumentSnapshot,accepted:DocumentSnapshot,scope:PrivateOwnerScope,now:number){
 const rec=receipt.data(),e=r.expected,k=keyword.data(),cf=confirm.data(),out=accepted.data();
 if(!rec||rec.schema!==1||rec.kind!=='owner_live_payment_verification'||rec.source!=='verified_razorpay_owner_inr1'||rec.reference!==r.reference||rec.notSale!==true||rec.currency!=='INR'||rec.amountPaise!==100||rec.linkId!==r.linkId||rec.linkId!==e?.linkId||e.reference!==r.reference||e.totalPaise!==100||!positive(e.createdAtMs)||!positive(e.expiresAtMs)||e.expiresAtMs<=e.createdAtMs||!positive(rec.capturedAtMs)||rec.capturedAtMs<e.createdAtMs-60000||rec.capturedAtMs>e.expiresAtMs||rec.capturedAtMs>now||!hex(rec.eventDigest)||!/^plink_[A-Za-z0-9]{1,80}$/.test(rec.linkId)||!/^pay_[A-Za-z0-9]{1,80}$/.test(rec.paymentId)||!/^order_[A-Za-z0-9]{1,80}$/.test(rec.gatewayOrderId)||!['upi','card','netbanking','wallet'].includes(rec.method))return fail('Immutable owner capture evidence requires review.');
 if(!ownerSource(k,p.keywordMessageId,p.keywordAtMs,p)||k?.type!=='text'||k.content?.text!=='WW OWNER INR1 TEST '+p.nonce||!ownerSource(cf,p.confirmMessageId,p.confirmAtMs,p)||cf?.type!=='interactive'||cf.content?.replyId!=='ww_owner_inr1_confirm_'+p.nonce||!out||out.direction!=='outbound'||out.phoneNumberId!==scope.phoneNumberId||out.waId!==p.recipient||out.wamid!==p.confirmWamid||out.ownerPaymentPilotEvidenceId!==accepted.id||out.type!=='interactive'||!(out.messageAt instanceof Timestamp)||out.messageAt.toMillis()<p.keywordAtMs||out.messageAt.toMillis()>p.confirmAtMs+999)return fail('Signed owner keyword and confirmation context need review.');
 return rec;
}
/** Same complete bounded signed owner conversation and profile/Auth fences
 * that previously lived inline in the linear activation review. */
export async function requirePrivateOwnerReviewSource(input:{actorUid:string;scope:PrivateOwnerScope;now:number;auth:PrivateOwnerAuthReader;user:DocumentSnapshot;pSnap:DocumentSnapshot;rSnap:DocumentSnapshot;p:Row;r:Row;receipt:DocumentSnapshot;rec:Row;conv:DocumentSnapshot;history:QuerySnapshot;staff:QuerySnapshot;stop1:DocumentSnapshot;stop2:DocumentSnapshot;stop3:DocumentSnapshot}){
 const {actorUid,scope,now,auth,user,pSnap,rSnap,p,r,receipt,rec,conv,history,staff,stop1,stop2,stop3}=input,c=conv.data();
 if(user.id!==actorUid||!role(user.data()))throw new HttpsError('permission-denied','Only the verified active Super Admin may arm this test.');
 if(staff.size>1000||staff.docs.some(x=>x.id!==actorUid&&[mobile(x.data().phone),mobile(x.data().mobile)].includes(p.recipient)))return fail('Owner recipient identity is ambiguous.');
 const profile=user.data()!;
 if(!absent(profile.phone)&&mobile(profile.phone)!==p.recipient||!absent(profile.mobile)&&mobile(profile.mobile)!==p.recipient||!await currentPrivateOwnerAuth(auth,actorUid,p.recipient))return fail('Current Super Admin Authentication or phone no longer matches.');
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
 return {ownerUid:actorUid,ownerRevision:rev(user),recipientHash:sha(p.recipient),pilotRevision:rev(pSnap),paymentRevision:rev(rSnap),receiptRevision:rev(receipt),receiptReference:r.reference,ownerCaptureEventDigest:rec.eventDigest,acceptedPayNowHash:p.payWamidHash,payMessageId:payMessage.id,payMessageRevision:rev(payMessage),sourceMessageId:source.id,sourceMessageRevision:rev(source),sourceAtMs:last};
}
/** Current historical identity revisions only. Each runtime must separately
 * validate its own immutable publication, explicit activation receipt,
 * current signed inbound/STOP/other-claim fences, and atomic one-use claim. */
export async function privateOwnerIdentityCurrent(input:{a:Row;actorSnap:DocumentSnapshot;scope:PrivateOwnerScope;recipient:string;auth?:PrivateOwnerAuthReader;p:DocumentSnapshot;r:DocumentSnapshot;receipt:DocumentSnapshot;payMessage:DocumentSnapshot;source:DocumentSnapshot;staff:QuerySnapshot}){
 const {a,actorSnap,scope,recipient,auth,p,r,receipt,payMessage,source,staff}=input;
 if(!a||a.ownerUid!==actorSnap.id||!role(actorSnap.data())||a.ownerRevision!==rev(actorSnap)||a.recipientHash!==sha(recipient)||!same(a.scope,scope))return false;
 if(rev(p)!==a.pilotRevision||rev(r)!==a.paymentRevision||rev(receipt)!==a.receiptRevision||p.data()?.state!=='pay_sent'||p.data()?.actorUid!==a.ownerUid||p.data()?.recipient!==recipient||!same(p.data(),scope)||r.data()?.state!=='verified_capture'||r.data()?.uid!==a.ownerUid||r.data()?.reference!==a.receiptReference||receipt.data()?.eventDigest!==a.ownerCaptureEventDigest||p.data()?.payWamidHash!==a.acceptedPayNowHash||rev(payMessage)!==a.payMessageRevision||rev(source)!==a.sourceMessageRevision||staff.size>1000||staff.docs.some(x=>x.id!==a.ownerUid&&[mobile(x.data().phone),mobile(x.data().mobile)].includes(recipient)))return false;
 const profile=actorSnap.data()!;
 if(!absent(profile.phone)&&mobile(profile.phone)!==recipient||!absent(profile.mobile)&&mobile(profile.mobile)!==recipient)return false;
 return auth?currentPrivateOwnerAuth(auth,a.ownerUid,recipient):true;
}
