/** Exact bounded read fence for previously reserved visual payment links.
 * No provider I/O, cancellation, customer lookup or captured-order mutation. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export type OpenPaymentState='clear'|'pending'|'review';
const settled=new Set(['captured']);
const open=new Set(['prepared','create_reserved','create_unknown','link_created','send_reserved','send_unknown','sent','cancel_reserved','cancel_unknown','capture_review']);
export type VisualUnpaidClosure={schema:1;reference:string;fingerprint:string;linkId:string;keyBindingDigest:string;merchantAccountId:string;totalPaise:number;expiresAtMs:number;status:'expired'|'cancelled';providerTerminalAtMs:number;verifiedAtMs:number;actionJobId:string;actionMessageId:string};
export const visualUnpaidClosureDigest=(v:VisualUnpaidClosure)=>hash(JSON.stringify(['visual-payment-closure-v1',v.schema,v.reference,v.fingerprint,v.linkId,v.keyBindingDigest,v.merchantAccountId,v.totalPaise,v.expiresAtMs,v.status,v.providerTerminalAtMs,v.verifiedAtMs,v.actionJobId,v.actionMessageId]));
export async function readVerifiedVisualUnpaidClosure(db:Firestore,tx:Transaction,v:Record<string,any>){
 if(v.state!=='closed_unpaid'||!/^[a-f0-9]{64}$/.test(String(v.unpaidClosureId??'')))return false;
 const d=(await tx.get(db.doc('automationVisualCheckoutUnpaidReceipts/'+v.unpaidClosureId))).data() as VisualUnpaidClosure|undefined;
 if(!d||d.schema!==1||d.reference!==v.reference||d.fingerprint!==v.fingerprint||d.linkId!==v.linkId||d.keyBindingDigest!==v.keyBindingDigest||d.merchantAccountId!==v.merchantAccountId||d.totalPaise!==v.quote?.totalPaise||d.expiresAtMs!==v.expiresAtMs||!['expired','cancelled'].includes(d.status)||!Number.isSafeInteger(d.providerTerminalAtMs)||!Number.isSafeInteger(d.verifiedAtMs)||d.providerTerminalAtMs>d.verifiedAtMs+60000||!Number.isSafeInteger(v.confirmation?.eventAtMs)||d.providerTerminalAtMs<v.confirmation.eventAtMs-60000||d.status==='expired'&&d.providerTerminalAtMs<d.expiresAtMs||!/^[a-f0-9]{64}$/.test(d.actionJobId)||!/^[a-f0-9]{64}$/.test(d.actionMessageId)||visualUnpaidClosureDigest(d)!==v.unpaidClosureId)return false;
 return true;
}
type OpenPaymentInput={scope:{accountId:string;phoneNumberId:string};conversationId:string;waId:string;excludeReference?:string};
export type OpenPaymentDetail={state:'clear'|'review'}|{state:'pending';reference:string;fingerprint:string;providerState:string};
export async function inspectOpenVisualPaymentDetail(db:Firestore,tx:Transaction,i:OpenPaymentInput):Promise<OpenPaymentDetail>{
 if(!/^91[6-9]\d{9}$/.test(i.waId)||i.scope.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(i.scope.phoneNumberId)||i.conversationId!==hash(i.scope.phoneNumberId+':'+i.waId))return {state:'review'};
 const q=await tx.get(db.collection('automationVisualCheckoutIntents').where('confirmation.conversationId','==',i.conversationId).limit(101));
 if(q.size>100)return {state:'review'};
 let pending:Extract<OpenPaymentDetail,{state:'pending'}>|null=null;
 for(const d of q.docs){const v=d.data(),c=v.confirmation;if(v.schema!==1||!/^wwv_[a-f0-9]{30}$/.test(d.id)||v.reference!==d.id||c?.conversationId!==i.conversationId||c.waId!==i.waId||c.scope?.accountId!==i.scope.accountId||c.scope?.phoneNumberId!==i.scope.phoneNumberId)return {state:'review'};if(d.id===i.excludeReference)continue;
  if(v.state==='closed_unpaid'){if(!await readVerifiedVisualUnpaidClosure(db,tx,v))return {state:'review'};continue;}
  if(settled.has(v.state)){if(!/^[a-f0-9]{64}$/.test(String(v.captureReceiptId??''))||typeof v.paymentId!=='string'||typeof v.linkId!=='string')return {state:'review'};const receipt=await tx.get(db.doc('whatsappPaymentLinkCaptureReceipts/'+v.captureReceiptId));if(!receipt.exists||receipt.get('reference')!==d.id||receipt.get('outcome')!=='capture_applied'||receipt.get('paymentId')!==v.paymentId||receipt.get('linkId')!==v.linkId)return {state:'review'};continue;}
  if(!open.has(v.state)||pending||!/^[a-f0-9]{64}$/.test(String(v.fingerprint??'')))return {state:'review'};pending={state:'pending',reference:d.id,fingerprint:v.fingerprint,providerState:v.state};
 }
 return pending??{state:'clear'};
}

export async function inspectOpenVisualPayment(db:Firestore,tx:Transaction,i:OpenPaymentInput):Promise<OpenPaymentState>{return (await inspectOpenVisualPaymentDetail(db,tx,i)).state;}

/** A shared deterministic transaction lock serializes confirmation writes
 * across prepaid and COD without relying only on a query phantom check.
 * The previous exact intent remains the financial authority, including after
 * Stop/expiry. A later captured receipt can permit a genuinely new order. */
import {FieldValue} from 'firebase-admin/firestore';
export type CheckoutLockInput={scope:{accountId:string;phoneNumberId:string};conversationId:string;waId:string;runId:string};
const lockPath=(i:CheckoutLockInput)=>'automationVisualCheckoutOpenLocks/'+i.conversationId;
const verifiedScope=(i:CheckoutLockInput)=>/^91[6-9]\d{9}$/.test(i.waId)&&i.scope.accountId==='1024692244044681'&&/^[1-9]\d{0,31}$/.test(i.scope.phoneNumberId)&&i.conversationId===hash(i.scope.phoneNumberId+':'+i.waId)&&/^[a-f0-9]{64}$/.test(i.runId);
export async function readVisualCheckoutCommitLock(db:Firestore,tx:Transaction,i:CheckoutLockInput){
 if(!verifiedScope(i))return null;
 const ref=db.doc(lockPath(i)),old=await tx.get(ref),d=old.data();
 // Migration: before the first lock on an existing line, the exact bounded
 // existing intent query detects pre-release pending links. Subsequent reads
 // still check it, so malformed or externally migrated state remains held.
 if(await inspectOpenVisualPayment(db,tx,i)!=='clear')return null;
 if(old.exists){
  if(!d||d.schema!==1||d.conversationId!==i.conversationId||d.waIdHash!==hash(i.waId)||d.scope?.accountId!==i.scope.accountId||d.scope?.phoneNumberId!==i.scope.phoneNumberId||!['prepaid','cod'].includes(d.lastMode)||!(/^[a-f0-9]{64}$/).test(String(d.confirmationDigest??''))||!(/^[a-f0-9]{64}$/).test(String(d.runId??'')))return null;
  if(d.lastMode==='prepaid'){
   if(!/^wwv_[a-f0-9]{30}$/.test(String(d.reference??'')))return null;
   const prior=await tx.get(db.doc('automationVisualCheckoutIntents/'+d.reference));
   if(!prior.exists||prior.get('confirmation.conversationId')!==i.conversationId||prior.get('reference')!==d.reference||prior.get('confirmation.runId')!==d.runId)return null;
   if(prior.get('state')==='closed_unpaid'){if(!await readVerifiedVisualUnpaidClosure(db,tx,prior.data()!))return null;}
   else{if(d.runId===i.runId||prior.get('state')!=='captured'||!(/^[a-f0-9]{64}$/).test(String(prior.get('captureReceiptId')??'')))return null;const receipt=await tx.get(db.doc('whatsappPaymentLinkCaptureReceipts/'+prior.get('captureReceiptId')));if(!receipt.exists||receipt.get('reference')!==d.reference||receipt.get('outcome')!=='capture_applied')return null;}
  }else{if(d.runId===i.runId||!/^wac_[a-f0-9]{64}$/.test(String(d.orderId??'')))return null;const order=await tx.get(db.doc('customerStoreOrders/'+d.orderId));if(!order.exists||order.get('source')!=='whatsapp_visual_full_cod_checkout'||order.get('visualCheckout.confirmationDigest')!==d.confirmationDigest||order.get('visualCheckout.runId')!==d.runId)return null;const receipt=await tx.get(db.doc('automationVisualCodConfirmationReceipts/'+d.confirmationDigest));if(!receipt.exists||receipt.get('source')!=='signed_visual_cod_confirmation'||receipt.get('orderId')!==d.orderId||receipt.get('confirmationDigest')!==d.confirmationDigest||receipt.get('confirmationMessageId')!==order.get('visualCheckout.confirmationMessageId')||receipt.get('signedQuoteDigest')!==order.get('visualCheckout.signedQuoteDigest'))return null;}
 }
 return {ref,scope:i.scope,conversationId:i.conversationId,waIdHash:hash(i.waId),runId:i.runId};
}
export function writeVisualCheckoutCommitLock(tx:Transaction,l:NonNullable<Awaited<ReturnType<typeof readVisualCheckoutCommitLock>>>,c:{mode:'prepaid';reference:string;confirmationDigest:string}|{mode:'cod';orderId:string;confirmationDigest:string}){
 if(!/^[a-f0-9]{64}$/.test(c.confirmationDigest)||c.mode==='prepaid'&&!/^wwv_[a-f0-9]{30}$/.test(c.reference)||c.mode==='cod'&&!/^wac_[a-f0-9]{64}$/.test(c.orderId))throw Error('Invalid checkout lock target.');
 tx.set(l.ref,{schema:1,scope:l.scope,conversationId:l.conversationId,waIdHash:l.waIdHash,runId:l.runId,lastMode:c.mode,confirmationDigest:c.confirmationDigest,...(c.mode==='prepaid'?{reference:c.reference}:{orderId:c.orderId}),updatedAt:FieldValue.serverTimestamp()});
}
