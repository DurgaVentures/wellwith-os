import {createHash} from 'node:crypto';
import {Timestamp,type DocumentData,type Firestore} from 'firebase-admin/firestore';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const sha=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export const CRM_META_ACCOUNT='948979444888034';
const metaId=(v:unknown):v is string=>typeof v==='string'&&/^[1-9]\d{0,31}$/.test(v);
export function verifiedCrmAdAcquisition(message:DocumentData|undefined,evidence:DocumentData|undefined,conversationId:string,messageId:string){
 if(!message||!evidence||!sha(conversationId)||!sha(messageId)||message.direction!=='inbound'||message.adInquiryEvidenceId!==messageId||typeof message.phoneNumberId!=='string'||typeof message.waId!=='string'||typeof message.wamid!=='string'||hash(message.phoneNumberId+':'+message.waId)!==conversationId||hash(message.phoneNumberId+':'+message.wamid)!==messageId||evidence.schemaVersion!==1||evidence.source!=='signed_whatsapp_webhook'||evidence.messageId!==messageId||evidence.conversationId!==conversationId||evidence.phoneNumberId!==message.phoneNumberId||evidence.waIdHash!==hash(message.waId)||evidence.firstEverInbound!==true||evidence.adReferralMatched!==true||evidence.kind==='stop'||!metaId(evidence.adId)||!sha(evidence.clickHash)||evidence.accountId!==CRM_META_ACCOUNT||!(message.messageAt instanceof Timestamp)||message.messageAt.toMillis()!==evidence.eventAtMs)return null;
 return {version:1,source:'Meta WhatsApp',accountId:evidence.accountId,adId:evidence.adId,sourceRunId:hash(conversationId+':'+messageId),evidenceId:messageId,conversationId,acquiredAt:message.messageAt};
}
export async function readExactHistoricalCrmAdAcquisition(db:Firestore,leadId:string){
 // Only an immutable run that CREATED this exact lead, never message by mobile.
 const runs=db.collection('whatsappWorkflowRuns');
 // Exact equality-only creator queries use existing single-field index merging;
 // returning conversations can record unlimited later runs without obscuring the creator.
 const groups=await Promise.all(['created_assigned','created_unassigned'].map(result=>runs.where('leadId','==',leadId).where('result','==',result).limit(2).get()));
 const creators=groups.flatMap(group=>group.docs);
 if(creators.length!==1)return null;
 const run=creators[0],conversationId=run.get('conversationId'),messageId=run.get('messageId');
 if(!sha(conversationId)||!sha(messageId)||run.id!==hash(conversationId+':'+messageId))return null;
 const [message,evidence]=await Promise.all([db.doc('whatsappConversations/'+conversationId+'/messages/'+messageId).get(),db.doc('whatsappAdInboundEvidence/'+messageId).get()]);
 return verifiedCrmAdAcquisition(message.data(),evidence.data(),conversationId,messageId);
}

