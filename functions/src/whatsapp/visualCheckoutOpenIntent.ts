/** Exact bounded read fence for previously reserved visual payment links.
 * No provider I/O, cancellation, customer lookup or captured-order mutation. */
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import {createHash} from 'node:crypto';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export type OpenPaymentState='clear'|'pending'|'review';
const settled=new Set(['captured']);
const open=new Set(['prepared','create_reserved','create_unknown','link_created','send_reserved','send_unknown','sent','capture_review']);
export async function inspectOpenVisualPayment(db:Firestore,tx:Transaction,i:{scope:{accountId:string;phoneNumberId:string};conversationId:string;waId:string;excludeReference?:string}):Promise<OpenPaymentState>{
 if(!/^91[6-9]\d{9}$/.test(i.waId)||i.scope.accountId!=='1024692244044681'||!/^[1-9]\d{0,31}$/.test(i.scope.phoneNumberId)||i.conversationId!==hash(i.scope.phoneNumberId+':'+i.waId))return 'review';
 const q=await tx.get(db.collection('automationVisualCheckoutIntents').where('confirmation.conversationId','==',i.conversationId).limit(101));
 if(q.size>100)return 'review';
 let pending=0;
 for(const d of q.docs){const v=d.data(),c=v.confirmation;if(v.schema!==1||!/^wwv_[a-f0-9]{30}$/.test(d.id)||v.reference!==d.id||c?.conversationId!==i.conversationId||c.waId!==i.waId||c.scope?.accountId!==i.scope.accountId||c.scope?.phoneNumberId!==i.scope.phoneNumberId)return 'review';if(d.id===i.excludeReference)continue;
  if(settled.has(v.state)){if(!/^[a-f0-9]{64}$/.test(String(v.captureReceiptId??''))||typeof v.paymentId!=='string'||typeof v.linkId!=='string')return 'review';continue;}
  if(!open.has(v.state))return 'review';pending++;
 }
 return pending===0?'clear':pending===1?'pending':'review';
}
