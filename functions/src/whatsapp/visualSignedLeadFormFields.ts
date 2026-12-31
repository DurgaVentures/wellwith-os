/** Canonical lead-field materialization from an already validated, current
 * signed customer native form. This helper only plans writes; caller adds them
 * to the transaction which admits the signed reply and creates its claim. */
import {createHash} from 'node:crypto';
import {FieldValue,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import type {SubmittedAddress} from './visualAddressForm.js';
import {inspectOpenVisualPayment} from './visualCheckoutOpenIntent.js';
import {customerActivationPath,CUSTOMER_CHECKOUT_EXECUTION_SCOPE} from './visualCheckoutCustomerExecution.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const digest=(x:unknown)=>hash(JSON.stringify(x));
const id=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(s)&&!/^__.*__$/.test(s);
const hex=(s:unknown):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const mobile=(v:unknown)=>typeof v==='string'?/^(?:0|\+?91[ -]?)?([6-9]\d{9})$/.exec(v.trim())?.[1]??'':'';
const variants=(n:string)=>[n,'91'+n,'+91'+n,'0'+n,'+91 '+n,'+91-'+n,'91 '+n,'91-'+n];
const keys=['name','address','city','pincode','state'] as const;
type Profile=Pick<SubmittedAddress,typeof keys[number]>;
const profile=(a:Record<string,unknown>):Profile=>({name:String(a.name??''),address:String(a.address??''),city:String(a.city??''),pincode:String(a.pincode??''),state:String(a.state??'')});
const acceptable=(a:Profile)=>keys.every(k=>typeof a[k]==='string'&&!/[\u0000-\u001f\u007f]/.test(a[k])&&a[k]===a[k].trim())&&a.name.length>=2&&a.name.length<=100&&!/^(cash|walk[ -]?in( customer)?)$/i.test(a.name)&&a.address.length>=8&&a.address.length<=201&&a.city.length>=2&&a.city.length<=70&&a.state.length>=2&&a.state.length<=70&&/^[1-9]\d{5}$/.test(a.pincode);
type Identity={scope:{accountId:string;phoneNumberId:string};workflowId:string;version:number;epoch:number;runId:string;conversationId:string;waId:string;customerActivationProofDigest:string;assignNodeId:string;followUpNodeId:string;actorUid:string;eventId:string;eventAtMs:number;acceptedAtMs:number;formJobId:string};
type State='saved'|'unchanged'|'held_identity'|'held_staff_edit'|'held_payment';
export type LeadFormCapture={schema:1;state:State;leadId?:string;profileDigest?:string;formJobId:string;acceptedAtMs:number};
const marker=(i:Identity,state:State,leadId?:string,profileDigest?:string):LeadFormCapture=>({schema:1,state,formJobId:i.formJobId,acceptedAtMs:i.acceptedAtMs,...(leadId?{leadId}:{}),...(profileDigest?{profileDigest}:{})});
export async function planSignedLeadFormFields(db:Firestore,tx:Transaction,i:Identity,address:SubmittedAddress){
 const n=mobile(i.waId),fields=profile(address),held=()=>({capture:marker(i,'held_identity')});
 if(!/^91[6-9]\d{9}$/.test(i.waId)||address.mobile!==n||i.conversationId!==hash(i.scope.phoneNumberId+':'+i.waId)||!hex(i.runId)||!hex(i.eventId)||!hex(i.customerActivationProofDigest)||!hex(i.formJobId)||!id(i.actorUid)||!id(i.assignNodeId)||!id(i.followUpNodeId)||!Number.isSafeInteger(i.acceptedAtMs)||i.acceptedAtMs<=0||i.eventAtMs<Math.floor(i.acceptedAtMs/1000)*1000||!acceptable(fields))return held();
 const claimPath=customerActivationPath(i.scope,i.epoch)+'/runs/'+i.runId,linkPath='whatsappWorkflowLeadLinks/'+hash(n),[run,link,conv]=await Promise.all([tx.get(db.doc(claimPath)),tx.get(db.doc(linkPath)),tx.get(db.doc('whatsappConversations/'+i.conversationId))]);
 const lists=await Promise.all([...['mobile','mobileNormalized','alternateMobile'].map(k=>tx.get(db.collection('leads').where(k,'in',variants(n)).limit(2))),tx.get(db.collection('leads').where('whatsappConversationId','==',i.conversationId).limit(2))]);
 const r=run.data(),v=conv.data(),scopeKey=digest(['automation-authoring-v1',i.scope.accountId,i.scope.phoneNumberId]);
 if(!r||r.schema!==1||r.scopeKey!==scopeKey||r.workflowId!==i.workflowId||r.version!==i.version||r.epoch!==i.epoch||r.executionScope!==CUSTOMER_CHECKOUT_EXECUTION_SCOPE||r.customerActivationProofDigest!==i.customerActivationProofDigest||r.runId!==i.runId||r.conversationId!==i.conversationId||r.waIdHash!==hash(i.waId)||!hex(r.initialMessageId)||r.assignNodeId!==i.assignNodeId||r.followUpNodeId!==i.followUpNodeId||v?.waId!==i.waId||v.phoneNumberId!==i.scope.phoneNumberId||!id(link.get('leadId')))return held();
 const receipt=(await tx.get(db.doc('whatsappWorkflowRuns/'+hash(i.conversationId+':'+r.initialMessageId)))).data(),receiptId=digest(['visual-crm-v1',i.scope.phoneNumberId,i.workflowId,i.version,i.epoch,i.runId,i.assignNodeId,i.followUpNodeId]),leadId=link.get('leadId');
 if(!receipt||receipt.visualCrmReceiptId!==receiptId||receipt.visualRunId!==i.runId||receipt.visualAssignNodeId!==i.assignNodeId||receipt.visualFollowUpNodeId!==i.followUpNodeId||receipt.workflowId!==i.workflowId||receipt.workflowRevision!==i.version||receipt.activationVersion!==i.epoch||receipt.conversationId!==i.conversationId||receipt.messageId!==r.initialMessageId||receipt.leadId!==leadId||!['created_assigned','created_unassigned','existing_lead'].includes(receipt.result))return held();
 const matches=new Map<string,DocumentSnapshot>();for(const q of lists)for(const d of q.docs)matches.set(d.id,d);
 const lead=matches.get(leadId),l=lead?.data();
 if(matches.size!==1||!lead||!l||!lead.updateTime||l.source!=='WhatsApp'||l.whatsappConversationId!==i.conversationId||mobile(l.mobile)!==n||l.mobileNormalized!==undefined&&l.mobileNormalized!==''&&l.mobileNormalized!==n)return held();
 const profileDigest=digest(fields),current=profile(l);
 if(digest(current)===profileDigest)return {capture:marker(i,'unchanged',leadId,profileDigest)};
 // Any intervening edit after the form was offered must not be silently
 // overwritten. Firestore transaction retry also rechecks this timestamp.
 if(lead.updateTime.toMillis()>i.acceptedAtMs)return {capture:marker(i,'held_staff_edit',leadId)};
 if(await inspectOpenVisualPayment(db,tx,{scope:i.scope,conversationId:i.conversationId,waId:i.waId})!=='clear')return {capture:marker(i,'held_payment',leadId)};
 return {capture:marker(i,'saved',leadId,profileDigest),update:{path:lead.ref.path,data:{...fields,updatedAt:FieldValue.serverTimestamp(),updatedBy:i.actorUid}}};
}
/** The profile update and the exact event claim were committed together.
 * Fresh quote replan may use only this exact revision, never staff edits. */
export async function verifySignedLeadFormApplied(db:Firestore,tx:Transaction,claim:DocumentSnapshot,capture:LeadFormCapture,address:SubmittedAddress){
 if(capture?.schema!==1||capture.state!=='saved'||!id(capture.leadId)||!hex(capture.profileDigest)||!claim.createTime||digest(profile(address))!==capture.profileDigest)return false;
 const lead=await tx.get(db.doc('leads/'+capture.leadId)),l=lead.data();
 return !!l&&!!lead.updateTime&&lead.updateTime.isEqual(claim.createTime)&&l.source==='WhatsApp'&&digest(profile(l))===capture.profileDigest&&mobile(l.mobile)===address.mobile&&l.whatsappConversationId===claim.get('conversationId');
}
