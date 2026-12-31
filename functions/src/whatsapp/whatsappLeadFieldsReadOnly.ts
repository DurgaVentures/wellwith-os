/** Lead fields remain readable for one verified chat-linked CRM lead even
 * when customer/order identity needs review. No customer master/history
 * or order eligibility is disclosed or altered by this fallback. */
import {createHash} from 'node:crypto';
import type {Firestore,DocumentSnapshot} from 'firebase-admin/firestore';
const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const hex=(s:unknown)=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const mobile=(s:unknown)=>typeof s==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(s.trim())?.[1]??'':'';
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const roles=new Set(['owner','super_admin','manager','telecaller','cashier']);
export async function readLinkedLeadFieldsForOrderReview(db:Firestore,uid:string,conversationId:string,expectedLine:string){
 if(!id(uid)||!hex(conversationId)||!/^[1-9]\d{0,31}$/.test(expectedLine))return null;
 return db.runTransaction(async tx=>{
  const [person,chat]=await Promise.all([tx.get(db.doc('users/'+uid)),tx.get(db.doc('whatsappConversations/'+conversationId))]),p=person.data(),c=chat.data(),n=mobile(c?.waId);
  if(!p||p.status!=='active'||!roles.has(p.role)||!c||!['owner','super_admin'].includes(p.role)&&c.assignedToUid!==uid||c.phoneNumberId!==expectedLine||!n||!(c.waId===n||c.waId==='91'+n)||conversationId!==hash(expectedLine+':'+c.waId))return null;
  const link=await tx.get(db.doc('whatsappWorkflowLeadLinks/'+hash(n))),leadId=link.get('leadId');if(!id(leadId))return null;
  const queries=await Promise.all([...['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('leads').where(k,'in',variants(n)).limit(2))),tx.get(db.collection('leads').where('whatsappConversationId','==',conversationId).limit(2))]);
  const matches=new Map<string,DocumentSnapshot>();for(const q of queries)for(const d of q.docs)matches.set(d.id,d);
  const lead=matches.get(leadId),l=lead?.data(),t=lead?.updateTime;
  if(matches.size!==1||!l||!t||l.source!=='WhatsApp'||l.whatsappConversationId!==conversationId||mobile(l.mobile)!==n||l.mobileNormalized!==undefined&&l.mobileNormalized!==''&&l.mobileNormalized!==n||!['owner','super_admin'].includes(p.role)&&l.assignedToUid!==uid)return null;
  const details=Object.fromEntries(['address','alternateMobile','city','name','pincode','state'].map(k=>[k,typeof l[k]==='string'?l[k].trim():'']));
  return {leadId,primaryMobile:n,version:hash(leadId+':'+t.seconds+':'+t.nanoseconds),details,orderReady:false,readOnly:true};
 },{readOnly:true});
}
