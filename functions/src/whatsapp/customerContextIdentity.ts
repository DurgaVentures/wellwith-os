import {createHash} from 'node:crypto';
import {type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
function normalized(value:unknown):string {
 if(typeof value!=='string')return '';
 return /^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(value.trim())?.[1]??'';
}
type Result={status:'verified';customer:DocumentSnapshot}|{status:'unmatched'|'review';customer:null};
/** Narrow legacy inbox lookup to one exact primary match. Alternate/legacy
 * aliases detect conflicts but never provide new access to historical records.
 * If supplied, conversationId must be bound to the same persisted sender.
 */
export async function lookupInboxCustomer(db:Firestore,waId:unknown,conversationId?:unknown):Promise<Result>{
 const n=normalized(waId);if(!n)return {status:'unmatched',customer:null};
 return db.runTransaction(async tx=>{
  if(conversationId!==undefined){
   if(typeof conversationId!=='string'||! /^[a-f0-9]{64}$/.test(conversationId))return {status:'review',customer:null};
   const c=(await tx.get(db.doc('whatsappConversations/'+conversationId))).data();
   if(!c||typeof c.waId!=='string'||typeof c.phoneNumberId!=='string'||hash(c.phoneNumberId+':'+c.waId)!==conversationId||c.waId!==waId||normalized(c.waId)!==n)return {status:'review',customer:null};
  }
  const customers=db.collection('customers');
  const canonical=await tx.get(customers.where('mobileNormalized','==',n).limit(2));
  if(canonical.empty)return {status:'unmatched',customer:null};
  if(canonical.size!==1)return {status:'review',customer:null};
  const customer=canonical.docs[0],d=customer.data();
  if(d.status!=='active'||normalized(d.mobile)!==n||typeof d.name!=='string'||!d.name.trim()||/^(cash|walk[ -]?in( customer)?)$/i.test(d.name.trim()))return {status:'review',customer:null};
  const variants=[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
  const others=await Promise.all(['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(customers.where(k,'in',variants).limit(2))));
  if(others.some(q=>q.docs.some(x=>x.id!==customer.id)))return {status:'review',customer:null};
  return {status:'verified',customer};
 });
}
