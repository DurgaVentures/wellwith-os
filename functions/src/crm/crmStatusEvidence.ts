/** Shared exact status evidence for #708 reporting, visible CRM and linked chat.
 * No duplicate persisted status, provider calls, assignment or capture writes. */
import {Timestamp,type Firestore,type QueryDocumentSnapshot,type DocumentSnapshot,type Query,type DocumentReference,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {leadStatus,isWhatsAppLead,saleChannels,type CallEvidence,type LeadEvidence,type SaleEvidence,type OrderEvidence} from './crmReportingModel.js';
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&!/^__.*__$/.test(v)&&v!=='.'&&v!=='..';
const str=(v:unknown,max=200)=>typeof v==='string'?v.slice(0,max):'';
const ms=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const paise=(v:unknown):number|null=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&Math.abs(n-v*100)<0.00001?n:null;};
export function callDoc(d:QueryDocumentSnapshot):CallEvidence|null{
 const x=d.data(),lead=d.ref.parent.parent;
 const timestamp=ms(x.createdAt);
 if(x.type!=='call'||!lead||lead.parent.path!=='leads'||timestamp===null)return null;
 const provider=x.provider==='manual'?'manual':typeof x.provider==='string'?x.provider:null;
 return {key:d.ref.path,leadId:lead.id,staffId:validId(x.createdBy)?x.createdBy:null,staffName:str(x.createdByName),recordedAtMs:timestamp,...(provider==='manual'&&x.timingVersion===1&&x.leadId===lead.id&&x.staffId===x.createdBy&&ms(x.startedAt)!==null?{manualStartedAtMs:ms(x.startedAt)!}:{}),outcome:str(x.outcome,40),provider,connectedReported:typeof x.connectedReported==='boolean'?x.connectedReported:null,talkSeconds:Number.isSafeInteger(x.talkDurationSeconds)&&x.talkDurationSeconds>=0?x.talkDurationSeconds:null};
}

export async function readCrmStatusEvidence(db:Firestore,d:DocumentSnapshot,tx?:Transaction,projected=false){
 const getQ=(q:Query)=>tx?tx.get(q):q.get();
 const getDoc=(r:DocumentReference)=>tx?tx.get(r):r.get();
 const fields=(q:Query,keys:string[])=>projected?q.select(...keys):q;
 const dispositionRef=db.doc('crmLeadDispositions/'+d.id);
   const data=d.data();if(!data||!isWhatsAppLead(data))throw new HttpsError('permission-denied','WhatsApp lead required.');
   const [history,disposition,sales,orders]=await Promise.all([
    getQ(fields(d.ref.collection('activities').orderBy('createdAt','desc').limit(13),['type','createdAt','createdBy','provider','timingVersion','leadId','staffId','startedAt','outcome','connectedReported','talkDurationSeconds'])),
    projected&&tx?tx.getAll(dispositionRef,{fieldMask:['value','updatedAt','version']}).then(a=>a[0]):getDoc(dispositionRef),
    getQ(fields(db.collection('sales').where('sourceLeadId','==',d.id).limit(21),['status','source','sourceLeadId','sourceLeadNo','sourceLeadAssignedToUid','sourceLeadAttributionCapturedAt','total','channel','invoiceIssuedAt','createdAt'])),
    getQ(fields(db.collection('customerReorderOrders').where('leadId','==',d.id).limit(21),['source','channel','leadId','customerId','conversationId','status','reviewedAt','reviewedBy']))
   ]);
   const historyCalls=history.docs.map(callDoc).filter((v):v is CallEvidence=>v!==null);
   let complete=history.size<13&&Number.isSafeInteger(data.callCount)&&data.callCount===historyCalls.length;
   let count=data.callCount;
   // A truly empty activity subcollection, together with no stored call markers, is
   // evidence of no logged call; do not infer zero for other legacy records.
   if(data.stage==='new'&&count===undefined&&!data.lastCallActivityId&&!data.lastCallAt&&!data.lastCallOutcome&&history.empty){
    if((await getQ(fields(d.ref.collection('activities').limit(1),['type']))).empty){count=0;complete=true;}
   }
   const hasContemporaryAnchor=typeof data.lastCallActivityId==='string'&&historyCalls.length>0&&historyCalls[0].key===d.ref.path+'/activities/'+data.lastCallActivityId;
   const partial=sales.size>20||orders.size>20;
   // POS's actual protected source link contains the exact lead ID, lead number
   // and an attribution capture timestamp; no mobile matching or draft billing.
   const saleRows:SaleEvidence[]=partial?[]:sales.docs.map(s=>{const v=s.data();return{id:s.id,leadId:d.id,staffId:validId(v.sourceLeadAssignedToUid)?v.sourceLeadAssignedToUid:null,completed:v.status==='completed'&&v.source==='crm'&&v.sourceLeadId===d.id&&v.sourceLeadNo===data.leadNo&&ms(v.sourceLeadAttributionCapturedAt)!==null&&saleChannels.has(v.channel),grossPaise:paise(v.total),channel:str(v.channel,40),issuedAtMs:ms(v.invoiceIssuedAt)??ms(v.createdAt)};});
   // A Sales Desk request is only Won after the protected owner/manager/dispatch
   // review accepts it; it contributes no billed revenue until an invoice exists.
   const orderRows:OrderEvidence[]=partial?[]:orders.docs.map(o=>{const v=o.data();return{id:o.id,leadId:d.id,confirmed:/^wa_[a-f0-9-]{36}$/i.test(o.id)&&v.source==='whatsapp_staff'&&v.channel==='customer_reorder_store'&&v.leadId===d.id&&validId(data.customerId)&&data.customerId===v.customerId&&typeof data.whatsappConversationId==='string'&&data.whatsappConversationId.length>0&&v.conversationId===data.whatsappConversationId&&['accepted','ready_for_fulfilment'].includes(v.status)&&ms(v.reviewedAt)!==null&&validId(v.reviewedBy)};});
   const le:LeadEvidence={id:d.id,stage:data.stage,callCount:count,disposition:disposition.get('value'),dispositionAtMs:ms(disposition.get('updatedAt'))??undefined,lostReason:data.lostReason,source:data.source,confirmedOrder:partial?null:saleRows.some(s=>s.completed)||orderRows.some(o=>o.confirmed)};
   const status=leadStatus(le,complete||hasContemporaryAnchor?historyCalls:[],complete);

 return {lead:le,historyCalls,complete,status,saleRows,orderRows,partial,dispositionVersion:Number.isSafeInteger(disposition.get('version'))?disposition.get('version') as number:0};
}
export const crmStatusReadRoles=new Set(['super_admin','owner','manager','marketing','telecaller']);
function denied(){throw new HttpsError('permission-denied','Current CRM reporting authorization required.');}
export async function readCrmLeadStatusesCore(db:Firestore,uid:string,role:string,input:unknown){
 if(!validId(uid)||!crmStatusReadRoles.has(role))denied();
 const x=input as Record<string,unknown>;
 if(!x||typeof x!=='object'||Array.isArray(x)||Object.keys(x).sort().join(',')!=='action,leadIds'||x.action!=='leadStatuses'||!Array.isArray(x.leadIds)||x.leadIds.length<1||x.leadIds.length>25||!x.leadIds.every(validId)||new Set(x.leadIds).size!==x.leadIds.length)throw new HttpsError('invalid-argument','Choose up to 25 visible lead IDs.');
 const profile=db.doc('users/'+uid),before=await profile.get();
 if(before.get('status')!=='active'||before.get('role')!==role)denied();
 const ids=x.leadIds as string[],rows:({id:string;status:string;stage:string;lastCallOutcome:string|null;dispositionVersion:number;revision:Timestamp}|null)[]=[];let next=0;
 await Promise.all(Array.from({length:Math.min(4,ids.length)},async()=>{while(next<ids.length){const index=next++,id=ids[index];rows[index]=await db.runTransaction(async tx=>{
  const d=await tx.get(db.doc('leads/'+id));if(!isWhatsAppLead(d.data())||role==='telecaller'&&d.get('assignedToUid')!==uid)return null;
  const e=await readCrmStatusEvidence(db,d,tx);if(!d.updateTime)return null;
  return {id,status:e.status,stage:str(d.get('stage'),40),lastCallOutcome:typeof d.get('lastCallOutcome')==='string'?str(d.get('lastCallOutcome'),40):null,dispositionVersion:e.dispositionVersion,revision:d.updateTime};
 });}}));
 
 // Reject reassignment or parent deletion after the per-lead snapshot, rather
 // than allowing a delayed response to reveal a prior telecaller lead.
 const current=await db.getAll(...ids.map(id=>db.doc('leads/'+id))),after=await profile.get();
 if(after.get('status')!=='active'||after.get('role')!==role||!before.updateTime||!after.updateTime||!before.updateTime.isEqual(after.updateTime))denied();
 return {rows:rows.flatMap((r,i)=>{if(!r||!isWhatsAppLead(current[i].data())||role==='telecaller'&&current[i].get('assignedToUid')!==uid||!current[i].updateTime?.isEqual(r.revision))return [];const {revision,...view}=r;return [view];})};
}
