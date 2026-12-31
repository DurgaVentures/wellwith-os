import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore,type QueryDocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {defineSecret} from 'firebase-functions/params';
import {fetchMetaAdsReport} from '../marketing/readMetaAdsInsights.js';
import {readExactHistoricalCrmAdAcquisition,CRM_META_ACCOUNT} from './crmAcquisitionEvidence.js';
import {callableCors} from '../config/cors.js';
import {dedupeCalls,hourlyLeaderboard,leadStatus,sourceReport,callConnection,callWorkAt,isWhatsAppLead,saleChannels,CRM_STATUS_BUCKETS,type CallEvidence,type LeadEvidence,type SaleEvidence,type Acquisition,type OrderEvidence} from './crmReportingModel.js';
const metaToken=defineSecret('META_ADS_READ_TOKEN');
const managerRoles=new Set(['super_admin','owner','manager','marketing']);
const roleAllowed=(role:string)=>managerRoles.has(role)||role==='telecaller';
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&!/^__.*__$/.test(v)&&v!=='.'&&v!=='..';
const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const startMs=(d:string)=>Date.parse(d+'T00:00:00Z')-19800000;
const str=(v:unknown,max=200)=>typeof v==='string'?v.slice(0,max):'';
const ms=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const paise=(v:unknown):number|null=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&Math.abs(n-v*100)<0.00001?n:null;};
const sourceFilters=new Set(['all','meta_verified','ad_unverified']);
const denied=()=>{throw new HttpsError('permission-denied','Current CRM reporting authorization required.');};
const held=(message:string)=>{throw new HttpsError('failed-precondition',message);};
function callDoc(d:QueryDocumentSnapshot):CallEvidence|null{
 const x=d.data(),lead=d.ref.parent.parent;
 const timestamp=ms(x.createdAt);
 if(x.type!=='call'||!lead||lead.parent.path!=='leads'||timestamp===null)return null;
 const provider=x.provider==='manual'?'manual':typeof x.provider==='string'?x.provider:null;
 return {key:d.ref.path,leadId:lead.id,staffId:validId(x.createdBy)?x.createdBy:null,staffName:str(x.createdByName),recordedAtMs:timestamp,...(provider==='manual'&&x.timingVersion===1&&x.leadId===lead.id&&x.staffId===x.createdBy&&ms(x.startedAt)!==null?{manualStartedAtMs:ms(x.startedAt)!}:{}),outcome:str(x.outcome,40),provider,connectedReported:typeof x.connectedReported==='boolean'?x.connectedReported:null,talkSeconds:Number.isSafeInteger(x.talkDurationSeconds)&&x.talkDurationSeconds>=0?x.talkDurationSeconds:null};
}
async function parallel<T,R>(items:readonly T[],width:number,fn:(v:T)=>Promise<R>):Promise<R[]>{
 const out:R[]=[];let p=0;
 await Promise.all(Array.from({length:Math.min(width,items.length)},async()=>{while(p<items.length){const i=p++;out[i]=await fn(items[i]);}}));
 return out;
}
export async function readCrmReportingCore(db:Firestore,uid:string,role:string,input:unknown,now=Date.now(),readMeta?:()=>Promise<string>){
 if(!validId(uid)||!roleAllowed(role))denied();
 const profileRef=db.doc('users/'+uid),before=await profileRef.get();
 if(before.get('status')!=='active'||before.get('role')!==role)denied();
 if(!input||typeof input!=='object'||Array.isArray(input))throw new HttpsError('invalid-argument','Choose report dates.');
 const x=input as Record<string,unknown>;
 if(!['activityDay,assigneeUid,cohortEnd,cohortStart,includeCohort,includeMeta','activityDay,assigneeUid,cohortEnd,cohortStart,includeCohort,includeMeta,sourceFilter'].includes(Object.keys(x).sort().join(','))||x.sourceFilter!==undefined&&!sourceFilters.has(String(x.sourceFilter))||!day(x.activityDay)||!day(x.cohortStart)||!day(x.cohortEnd)||x.cohortEnd<x.cohortStart||x.cohortEnd>new Date(now+19800000).toISOString().slice(0,10)||x.activityDay>new Date(now+19800000).toISOString().slice(0,10)||startMs(x.cohortEnd)-startMs(x.cohortStart)>90*86400000||typeof x.includeCohort!=='boolean'||typeof x.includeMeta!=='boolean'||!(x.assigneeUid===''||validId(x.assigneeUid)))throw new HttpsError('invalid-argument','Choose a valid report date and cohort range of at most 91 days.');
 const manager=managerRoles.has(role),assignee=manager?String(x.assigneeUid):uid,sourceFilter=String(x.sourceFilter??'all');
 if(!manager&&(x.includeCohort||x.assigneeUid!==''&&x.assigneeUid!==uid||sourceFilter!=='all'))denied();
 if(x.includeMeta&&(!['owner','super_admin'].includes(role)||!x.includeCohort||assignee))denied();
 const start=startMs(x.activityDay as string),end=start+86400000;
 let aq=db.collectionGroup('activities').where('type','==','call').where('createdAt','>=',Timestamp.fromMillis(start)).where('createdAt','<',Timestamp.fromMillis(end+86400000));
 if(assignee)aq=aq.where('createdBy','==',assignee);
 const rawCalls=await aq.orderBy('createdAt','asc').limit(10001).get();
 if(rawCalls.size>10000)held('Too many call records for this day. Filter a staff member.');
 const decodedCalls=dedupeCalls(rawCalls.docs.map(callDoc).filter((v):v is CallEvidence=>v!==null));
 // The one-time CRM cleanup deliberately retained archived child history. A
 // collection-group query can return children of a removed parent. Never count them.
 const leadIds=[...new Set(decodedCalls.map(c=>c.leadId))];
 const batches=Array.from({length:Math.ceil(leadIds.length/100)},(_,i)=>leadIds.slice(i*100,(i+1)*100));
 const live=new Set((await parallel(batches,4,async ids=>await db.getAll(...ids.map(id=>db.doc('leads/'+id))))).flat().filter(d=>isWhatsAppLead(d.data())).map(d=>d.id));
 const dayCalls=decodedCalls.filter(c=>callWorkAt(c)>=start&&callWorkAt(c)<end);
 const calls=dayCalls.filter(c=>live.has(c.leadId));
 const hourly=hourlyLeaderboard(calls);
 let cohort:unknown=null;
 if(x.includeCohort){
  // Range query uses existing single-field createdAt. Restrict by current assignee after
  // reading the bounded complete range (no new index or hidden partial result).
  const q=await db.collection('leads').where('createdAt','>=',Timestamp.fromMillis(startMs(x.cohortStart as string))).where('createdAt','<',Timestamp.fromMillis(startMs(x.cohortEnd as string)+86400000)).orderBy('createdAt','asc').limit(1001).get();
  if(q.size>1000)held('More than 1,000 leads in this cohort. Shorten your date range.');
  const leads=q.docs.filter(d=>isWhatsAppLead(d.data())&&(!assignee||d.get('assignedToUid')===assignee));
  const parts=await parallel(leads,8,async d=>{
   const data=d.data();
   const [history,disposition,sales,orders]=await Promise.all([
    d.ref.collection('activities').orderBy('createdAt','desc').limit(13).get(),
    db.doc('crmLeadDispositions/'+d.id).get(),
    db.collection('sales').where('sourceLeadId','==',d.id).limit(21).get(),
    db.collection('customerReorderOrders').where('leadId','==',d.id).limit(21).get()
   ]);
   const historyCalls=history.docs.map(callDoc).filter((v):v is CallEvidence=>v!==null);
   let complete=history.size<13&&Number.isSafeInteger(data.callCount)&&data.callCount===historyCalls.length;
   let count=data.callCount;
   // A truly empty activity subcollection, together with no stored call markers, is
   // evidence of no logged call; do not infer zero for other legacy records.
   if(data.stage==='new'&&count===undefined&&!data.lastCallActivityId&&!data.lastCallAt&&!data.lastCallOutcome&&history.empty){
    if((await d.ref.collection('activities').limit(1).get()).empty){count=0;complete=true;}
   }
   const hasContemporaryAnchor=typeof data.lastCallActivityId==='string'&&historyCalls.length>0&&historyCalls[0].key===d.ref.path+'/activities/'+data.lastCallActivityId;
   const verified=data.createdByAutomation==='whatsapp_crm_lead'||typeof data.whatsappConversationId==='string'&&data.whatsappConversationId.length>0?await readExactHistoricalCrmAdAcquisition(db,d.id):null;
   const acq:Acquisition|null=verified?.version===1&&verified.source==='Meta WhatsApp'&&verified.accountId===CRM_META_ACCOUNT&&typeof verified.adId==='string'&&/^[1-9]\d{0,31}$/.test(verified.adId)&&typeof verified.sourceRunId==='string'&&typeof verified.evidenceId==='string'?{leadId:d.id,source:'Meta WhatsApp',adId:verified.adId,verified:true}:null;
   const partial=sales.size>20||orders.size>20;
   // POS's actual protected source link contains the exact lead ID, lead number
   // and an attribution capture timestamp; no mobile matching or draft billing.
   const saleRows:SaleEvidence[]=partial?[]:sales.docs.map(s=>{const v=s.data();return{id:s.id,leadId:d.id,staffId:validId(v.sourceLeadAssignedToUid)?v.sourceLeadAssignedToUid:null,completed:v.status==='completed'&&v.source==='crm'&&v.sourceLeadId===d.id&&v.sourceLeadNo===data.leadNo&&ms(v.sourceLeadAttributionCapturedAt)!==null&&saleChannels.has(v.channel),grossPaise:paise(v.total),channel:str(v.channel,40),issuedAtMs:ms(v.invoiceIssuedAt)??ms(v.createdAt)};});
   // A Sales Desk request is only Won after the protected owner/manager/dispatch
   // review accepts it; it contributes no billed revenue until an invoice exists.
   const orderRows:OrderEvidence[]=partial?[]:orders.docs.map(o=>{const v=o.data();return{id:o.id,leadId:d.id,confirmed:/^wa_[a-f0-9-]{36}$/i.test(o.id)&&v.source==='whatsapp_staff'&&v.channel==='customer_reorder_store'&&v.leadId===d.id&&validId(data.customerId)&&data.customerId===v.customerId&&typeof data.whatsappConversationId==='string'&&data.whatsappConversationId.length>0&&v.conversationId===data.whatsappConversationId&&['accepted','ready_for_fulfilment'].includes(v.status)&&ms(v.reviewedAt)!==null&&validId(v.reviewedBy)};});
   const le:LeadEvidence={id:d.id,stage:data.stage,callCount:count,disposition:disposition.get('value'),dispositionAtMs:ms(disposition.get('updatedAt'))??undefined,lostReason:data.lostReason,source:data.source,confirmedOrder:partial?null:saleRows.some(s=>s.completed)||orderRows.some(o=>o.confirmed)};
   const status=leadStatus(le,complete||hasContemporaryAnchor?historyCalls:[],complete);
   const acquiredAtMs=ms(verified?.acquiredAt);
   const connected=historyCalls.some(v=>callConnection(v)==='reported'||callConnection(v)==='provider');
   return {lead:le,acq,acquiredAtMs,connected,saleRows,orderRows,partial,historyComplete:complete,status,row:{id:d.id,name:str(data.name),leadNo:str(data.leadNo,50),assignedTo:str(data.assignedTo),status,dispositionVersion:Number.isSafeInteger(disposition.get('version'))?disposition.get('version'):0,stage:str(data.stage,40)}};
  });
  const selected=parts.filter(p=>sourceFilter==='all'||sourceFilter==='meta_verified'&&p.acq!==null||sourceFilter==='ad_unverified'&&p.acq===null);
  const partialSales=selected.filter(p=>p.partial).length;
  const distributions=CRM_STATUS_BUCKETS.map(status=>({status,count:selected.filter(p=>p.status===status).length}));
  const exactSales=selected.flatMap(p=>p.saleRows);
  const exactOrders=selected.flatMap(p=>p.orderRows);
  const rows=sourceReport(selected.map(p=>p.lead),exactSales,selected.flatMap(p=>p.acq?[p.acq]:[]),exactOrders);
  const verifiedConverted=new Set(selected.filter(p=>p.status==='won').map(p=>p.lead.id));
  const adRows=Array.from(new Set(selected.flatMap(p=>p.acq?.adId?[p.acq.adId]:[]))).map(adId=>{
   const ids=new Set(selected.filter(p=>p.acq?.adId===adId).map(p=>p.lead.id));
   const linked=exactSales.filter(s=>ids.has(s.leadId)&&s.completed&&saleChannels.has(s.channel));
   let gross:number|null=0;
   for(const s of linked){if(s.grossPaise===null||gross===null||!Number.isSafeInteger(gross+s.grossPaise)){gross=null;break;}gross+=s.grossPaise;}
   const aligned=selected.filter(p=>p.acq?.adId===adId).every(p=>p.acquiredAtMs!==null&&p.acquiredAtMs>=startMs(x.cohortStart as string)&&p.acquiredAtMs<startMs(x.cohortEnd as string)+86400000);
   return {adId,leads:ids.size,won:[...ids].filter(id=>verifiedConverted.has(id)).length,confirmedRequests:exactOrders.filter(o=>ids.has(o.leadId)&&o.confirmed).length,completedInvoices:linked.length,grossPaise:gross,aligned,spendMicros:null as number|null,grossRoas:null as number|null};
  });
  let metaStatus=x.includeMeta?'No verified Meta acquisitions in this cohort.':'Not requested';
  if(x.includeMeta&&adRows.length){
   const endDay=x.cohortEnd as string,startDay=x.cohortStart as string;
   if(endDay>=new Date(now+19800000).toISOString().slice(0,10)||(startMs(endDay)-startMs(startDay))/86400000>=31)metaStatus='Choose a completed period of up to 31 days to verify Meta spend.';
   else if(!readMeta)metaStatus='Meta spend unavailable.';
   else try{
    const report=await fetchMetaAdsReport(await readMeta(),{start:startDay,end:endDay,level:'ad'},fetch,now);
    const data=JSON.parse(report.detailRaw).data as Record<string,unknown>[];
    for(const row of adRows){
     if(!row.aligned)continue;
     const matching=data.filter(v=>v.ad_id===row.adId);
     if(!matching.length)continue;
     let amount=0n;
     for(const v of matching){const [whole,fraction='']=String(v.spend).split('.');amount+=BigInt(whole)*1000000n+BigInt(fraction.padEnd(6,'0'));}
     if(amount>BigInt(Number.MAX_SAFE_INTEGER))continue;
     row.spendMicros=Number(amount);
     if(!partialSales&&row.grossPaise!==null&&amount>0n)row.grossRoas=row.grossPaise*10000/Number(amount);
    }
    metaStatus='Verified completed Meta ad report; unavailable where no exact matching row or acquisition period.';
   }catch{metaStatus='Meta spend could not be verified. No spend or ROAS estimated.';}
  }
  const knownConnected=selected.filter(p=>p.connected),knownConnectedConverted=knownConnected.filter(p=>verifiedConverted.has(p.lead.id)).length;
  cohort={metaStatus,knownConnected:knownConnected.length,knownConnectedConverted:partialSales?null:knownConnectedConverted,connectionUnknown:selected.filter(p=>!p.connected&&!p.historyComplete).length,total:selected.length,distributions,rows:selected.map(p=>p.row),sources:partialSales?null:rows,ads:partialSales?null:adRows,partialSalesLeadCount:partialSales,unknownCallHistory:selected.filter(p=>!p.historyComplete).length,won:partialSales?null:verifiedConverted.size,wonRatio:partialSales||selected.length===0?null:verifiedConverted.size/selected.length,confirmedRequests:partialSales?null:exactOrders.filter(o=>o.confirmed).length,completedInvoices:partialSales?null:exactSales.filter(s=>s.completed).length,assignee,spendScope:assignee?'unavailable_for_assignee':'whole_ad_account',sourceFilter,acquisitionSource:'WhatsApp',grossBasis:'completed linked invoices only (gross billed, not collected revenue)'};
 }
 const after=await profileRef.get();
 if(after.get('status')!=='active'||after.get('role')!==role||!before.updateTime||!after.updateTime||!before.updateTime.isEqual(after.updateTime))denied();
 return {activityDay:x.activityDay,recordedTime:'validated manual start when available; otherwise server recorded time',hourly,callCount:calls.length,invalidActivityCount:rawCalls.size-decodedCalls.length,excludedArchivedOrNonWhatsAppActivityCount:dayCalls.length-calls.length,cohort,checkedAtMs:Date.now(),complete:true};
}
const options={region:'asia-south1',cors:callableCors,serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',timeoutSeconds:540,maxInstances:2,concurrency:1} as const;
export const readCrmReporting=onCall({...options,secrets:[metaToken]},async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return readCrmReportingCore(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data,Date.now(),async()=>metaToken.value());
});
export async function setCrmLeadDispositionCore(db:Firestore,uid:string,role:string,input:unknown){
 if(!validId(uid)||!roleAllowed(role))denied();
 const x=input as any;
 if(!x||typeof x!=='object'||Object.keys(x).sort().join(',')!=='expectedStage,expectedVersion,leadId,reason,requestId,value'||!validId(x.leadId)||!['new','contacted','follow_up'].includes(x.expectedStage)||!Number.isSafeInteger(x.expectedVersion)||x.expectedVersion<0||!['cold','interested','active'].includes(x.value)||typeof x.reason!=='string'||x.reason.trim().length<2||x.reason.trim().length>500||typeof x.requestId!=='string'||!/^[a-f0-9-]{36}$/i.test(x.requestId))throw new HttpsError('invalid-argument','Choose a disposition and short reason.');
 const profile=db.doc('users/'+uid),lead=db.doc('leads/'+x.leadId),ref=db.doc('crmLeadDispositions/'+x.leadId),receipt=db.doc('crmLeadDispositionReceipts/'+createHash('sha256').update(uid+':'+x.requestId).digest('hex'));
 const digest=createHash('sha256').update(JSON.stringify([x.leadId,x.expectedStage,x.expectedVersion,x.value,x.reason.trim()])).digest('hex');
 return db.runTransaction(async tx=>{
  const [p,l,d,r]=await Promise.all([tx.get(profile),tx.get(lead),tx.get(ref),tx.get(receipt)]);
  if(p.get('status')!=='active'||p.get('role')!==role||!isWhatsAppLead(l.data())||!managerRoles.has(role)&&l.get('assignedToUid')!==uid)denied();
  if(r.exists){if(r.get('digest')!==digest)throw new HttpsError('already-exists','Disposition request changed.');return {saved:true,replayed:true,version:r.get('version')};}
  if(l.get('stage')!==x.expectedStage||(d.get('version')??0)!==x.expectedVersion)held('Lead disposition changed. Refresh before saving.');
  const version=x.expectedVersion+1,stamp=FieldValue.serverTimestamp();
  tx.set(ref,{leadId:x.leadId,value:x.value,version,reason:x.reason.trim(),updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{leadId:x.leadId,digest,actorUid:uid,previous:d.get('value')??'active',value:x.value,reason:x.reason.trim(),version,createdAt:stamp});
  return {saved:true,replayed:false,version};
 });
}
export const setCrmLeadDisposition=onCall(options,async req=>{
 if(!req.auth?.uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 return setCrmLeadDispositionCore(getFirestore(),req.auth.uid,String(req.auth.token.role??''),req.data);
});

