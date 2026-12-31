/** Isolated merchant-readiness proof from an already captured owner verification.
 * No callable/worker/webhook registration, provider create, payment capture,
 * activation or configuration write. The caller must use authoritative snapshots
 * and an explicit short-lived private review reservation. Never accepts raw
 * account IDs, credentials or event bytes from a UI. */
import {createHash} from 'node:crypto';
import {readSignedOwnerVerificationCapture,verifyOwnerVerificationCapture,validOwnerVerificationReference,razorpayOwnerVerificationProvider,type LinkExpected} from './paymentLinkProvider.js';
const h=(v:string)=>createHash('sha256').update(v).digest('hex');
const digest=(v:unknown)=>h(JSON.stringify(v));
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
const merchant=(v:unknown):v is string=>typeof v==='string'&&/^acc_[A-Za-z0-9]{1,80}$/.test(v);
const keyIdValid=(v:unknown):v is string=>typeof v==='string'&&/^rzp_live_[A-Za-z0-9]{4,80}$/.test(v);
type Scope={accountId:string;phoneNumberId:string};
export type HistoricalMerchantReservation={schema:1;requestId:string;ownerUid:string;scope:Scope;reference:string;receiptEventDigest:string;issuedAtMs:number;expiresAtMs:number;keyBindingDigest:string};
type RetainedRecord={schema:1;kind:string;uid:string;state:string;reference:string;receiptId:string;keyBindingDigest:string;expected:LinkExpected;amountPaise:number;currency:string;notSale:boolean};
type RetainedReceipt={schema:1;kind:string;source:string;reference:string;linkId:string;paymentId:string;gatewayOrderId:string;amountPaise:number;currency:string;method:string;capturedAtMs:number;eventDigest:string;notSale:boolean;reconciliationStatus:string};
type Input={reservation:HistoricalMerchantReservation;record:RetainedRecord;receipt:RetainedReceipt;actor:{uid:string;role:string;status:string};scope:Scope;now:number;keyId:string;raw:Buffer;signature:string;webhookSecret:string;eventId:string};
export type VerifiedHistoricalMerchant={schema:1;source:'retained_signed_owner_verification';scope:Scope;merchantAccountId:string;keyBindingDigest:string;ownerUid:string;receiptEventDigest:string;reviewRequestId:string;reviewedAtMs:number;proofDigest:string};
const sameScope=(a:Scope,b:Scope)=>a?.accountId===b?.accountId&&a?.phoneNumberId===b?.phoneNumberId;
export function inspectHistoricalMerchantReplay(i:Input){
 if(!i||!integer(i.now)||!keyIdValid(i.keyId)||!validId(i.scope?.accountId)||!validId(i.scope?.phoneNumberId))return null;
 const {reservation:r,record:o,receipt:p,actor:a}=i,keyBindingDigest=h('owner-inr1-key-v1:'+i.keyId);
 if(!r||r.schema!==1||!hex(r.requestId)||!a||a.status!=='active'||a.role!=='super_admin'||typeof a.uid!=='string'||!a.uid||a.uid.length>128||a.uid.includes('/')||a.uid!==r.ownerUid||!sameScope(r.scope,i.scope)||!integer(r.issuedAtMs)||!integer(r.expiresAtMs)||r.issuedAtMs>i.now||r.expiresAtMs<=i.now||r.expiresAtMs-r.issuedAtMs>15*60000||r.keyBindingDigest!==keyBindingDigest||!validOwnerVerificationReference(r.reference)||!hex(r.receiptEventDigest))return null;
 if(!o||o.schema!==1||o.kind!=='owner_live_payment_verification'||o.uid!==a.uid||!['verified_capture','captured_review'].includes(o.state)||o.notSale!==true||o.amountPaise!==100||o.currency!=='INR'||o.reference!==r.reference||o.receiptId!==r.reference||o.keyBindingDigest!==keyBindingDigest||o.expected?.reference!==r.reference||o.expected?.totalPaise!==100||o.expected?.linkId!==p?.linkId)return null;
 if(!p||p.schema!==1||p.kind!=='owner_live_payment_verification'||p.source!=='verified_razorpay_owner_inr1'||p.reference!==r.reference||p.notSale!==true||p.amountPaise!==100||p.currency!=='INR'||p.eventDigest!==r.receiptEventDigest||!integer(p.capturedAtMs)||p.capturedAtMs>r.issuedAtMs||p.reconciliationStatus!=='review_required')return null;
 const signal=readSignedOwnerVerificationCapture(i.raw,i.signature,i.webhookSecret,i.eventId,o.expected,i.now);
 if(!signal||signal.eventDigest!==p.eventDigest||signal.linkId!==p.linkId||signal.paymentId!==p.paymentId||signal.orderId!==p.gatewayOrderId||signal.method!==p.method||signal.captureAtMs>p.capturedAtMs)return null;
 let account:unknown;try{account=JSON.parse(i.raw.toString('utf8')).account_id;}catch{return null;}if(!merchant(account))return null;
 return {signal,account,keyBindingDigest};
}
/** The existing owner protocol's three exact GETs. The injectable fetcher is
 * required; no default external transport and no create/recover/capture call. */
export async function verifyHistoricalVisualCheckoutMerchant(i:Input,secret:string,fetcher:typeof fetch):Promise<VerifiedHistoricalMerchant|null>{
 try{const checked=inspectHistoricalMerchantReplay(i);if(!checked||typeof secret!=='string'||!secret||typeof fetcher!=='function')return null;
 const api=razorpayOwnerVerificationProvider(i.keyId,secret,fetcher),s=checked.signal;
 const [l,p,o]=await Promise.all([api.link(s.linkId),api.payment(s.paymentId),api.order(s.orderId)]);
 const proven=verifyOwnerVerificationCapture(i.record.expected,s,l,p,o);
 if(!proven||proven.eventDigest!==i.receipt.eventDigest||proven.captureAtMs!==i.receipt.capturedAtMs||proven.totalPaise!==100)return null;
 const base={schema:1 as const,source:'retained_signed_owner_verification' as const,scope:{accountId:i.scope.accountId,phoneNumberId:i.scope.phoneNumberId},merchantAccountId:checked.account,keyBindingDigest:checked.keyBindingDigest,ownerUid:i.actor.uid,receiptEventDigest:i.receipt.eventDigest,reviewRequestId:i.reservation.requestId,reviewedAtMs:i.now};
 return {...base,proofDigest:digest(['visual-checkout-merchant-review-v1',base])};
 }catch{return null;}
}
