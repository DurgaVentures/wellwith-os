/** CRM facts use the same exact status/call/acquisition validators as the existing CRM UI.
 * Neither external provider requests nor CRM writes are available here. */
import {createHash} from 'node:crypto';
import {Timestamp,DocumentReference,type Firestore,type Transaction,type Query,type DocumentSnapshot} from 'firebase-admin/firestore';
import {readCrmStatusEvidence,callDoc} from '../crm/crmStatusEvidence.js';
import {CRM_STATUS_BUCKETS,callWorkAt,dedupeCalls,hourlyLeaderboard,isWhatsAppLead,sourceReport,type Acquisition,type CallEvidence} from '../crm/crmReportingModel.js';
import {verifiedCrmAdAcquisition} from '../crm/crmAcquisitionEvidence.js';
import {CoverageLimit,reserveBiQueries,type QueryBudget} from './biReadPort.js';
import type {BiInput} from './biContract.js';
import type {View} from './biReports.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const hex=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const start=(date:string)=>Date.parse(date+'T00:00:00+05:30');
const siteStaffKey=(uid:string|null)=>uid?hash('wellwith-bi-staff:'+uid).slice(0,12):null;
const leadMask=['source','leadNo','stage','callCount','lastCallActivityId','lastCallAt','lastCallOutcome','lostReason','createdAt','customerId','createdByAutomation','whatsappConversationId'];
const consume=(budget:QueryBudget,name:string,n:number)=>{budget.remaining-=n;budget.counts[name]=(budget.counts[name]??0)+n;if(budget.remaining<0)throw new CoverageLimit(name);};
// The original CRM helper is immutable in deployed source-closure tests.
 // Give it only its existing three collection reads through masks, preserving
 // all canonical evidence calculations without modifying the operational helper.
 async function maskedCrmProof(db:Firestore,tx:Transaction,lead:DocumentSnapshot){
  const activities=['type','createdAt','createdBy','provider','timingVersion','leadId','staffId','startedAt','outcome','connectedReported','talkDurationSeconds'];
  const masks:Record<string,string[]>={
   sales:['status','source','sourceLeadId','sourceLeadNo','sourceLeadAssignedToUid','sourceLeadAttributionCapturedAt','total','channel','invoiceIssuedAt','createdAt'],
   customerReorderOrders:['source','channel','leadId','customerId','conversationId','status','reviewedAt','reviewedBy']
  };
  const safeDb=Object.freeze({
   collection:(name:string)=>{if(!Object.hasOwn(masks,name))throw Error('CRM evidence source denied');return db.collection(name).select(...masks[name]);},
   doc:(path:string)=>{if(path!=='crmLeadDispositions/'+lead.id)throw Error('CRM evidence document denied');return db.doc(path);}
  }) as unknown as Firestore;
  const safeLead=Object.freeze({id:lead.id,data:()=>lead.data(),ref:Object.freeze({
   path:lead.ref.path,collection:(name:string)=>{if(name!=='activities')throw Error('CRM evidence subcollection denied');return lead.ref.collection(name).select(...activities);}
  })}) as unknown as DocumentSnapshot;
  const safeTx=Object.freeze({
   get:(r:Query|DocumentReference)=>r instanceof DocumentReference?
    r.path==='crmLeadDispositions/'+lead.id?tx.getAll(r,{fieldMask:['value','updatedAt','version']}).then(a=>a[0]):Promise.reject(Error('CRM evidence document denied')):tx.get(r)
  }) as unknown as Transaction;
  return readCrmStatusEvidence(safeDb,safeLead,safeTx);
 }
async function exactAcquisition(db:Firestore,tx:Transaction,leadId:string){
 const creators=[];for(const result of ['created_assigned','created_unassigned']){const q=await tx.get(db.collection('whatsappWorkflowRuns').where('leadId','==',leadId).where('result','==',result).select('conversationId','messageId').limit(2));creators.push(...q.docs);}
 if(creators.length!==1)return null;
 const r=creators[0],c=r.get('conversationId'),m=r.get('messageId');
 if(!hex(c)||!hex(m)||r.id!==hash(c+':'+m))return null;
 const [message]=await tx.getAll(db.doc('whatsappConversations/'+c+'/messages/'+m),{fieldMask:['direction','adInquiryEvidenceId','phoneNumberId','waId','wamid','messageAt']});
 const [evidence]=await tx.getAll(db.doc('whatsappAdInboundEvidence/'+m),{fieldMask:['schemaVersion','source','messageId','conversationId','phoneNumberId','waIdHash','firstEverInbound','adReferralMatched','kind','adId','clickHash','accountId','eventAtMs']});
 return verifiedCrmAdAcquisition(message.data(),evidence.data(),c,m);
}
export async function readBiCrm(db:Firestore,tx:Transaction,i:BiInput,budget:QueryBudget):Promise<View>{
 const first=start(i.from),after=start(i.to)+86400000;
 // Exact canonical cohort / linked orders and invoices. Reserve worst-case
 // reads before invoking existing bounded evidence logic (max 57/lead + six
 // exact acquisition reads). This count is an upper bound, not billed usage.
 const cap=Math.min(100,Math.max(0,Math.floor((budget.remaining-1)/64)),Math.max(0,Math.floor((budget.queryLimit-budget.queries-1)/10)));
 if(cap<1)throw new CoverageLimit('crmEvidence');
 reserveBiQueries(budget,1,'crmLeadDocuments');const cohort=await tx.get(db.collection('leads').where('createdAt','>=',Timestamp.fromMillis(first)).where('createdAt','<',Timestamp.fromMillis(after)).select(...leadMask).limit(cap+1));
 consume(budget,'crmLeadDocuments',Math.max(1,cohort.size));
 if(cohort.size>cap)throw new CoverageLimit('crmLeadDocuments');
 const leads=cohort.docs.filter(d=>isWhatsAppLead(d.data()));
 const parts:{proof:Awaited<ReturnType<typeof readCrmStatusEvidence>>;acquisition:Acquisition|null}[]=[];
 for(const d of leads){
  reserveBiQueries(budget,10,'crmEvidence');consume(budget,'crmEvidenceReadBudgetUpperBound',64);
  const proof=await maskedCrmProof(db,tx,d);
  const v=d.data();const a=v.createdByAutomation==='whatsapp_crm_lead'||typeof v.whatsappConversationId==='string'&&v.whatsappConversationId?await exactAcquisition(db,tx,d.id):null;
  const good=a&&a.acquiredAt.toMillis()>=first&&a.acquiredAt.toMillis()<after;
  const acquisition:Acquisition|null=good?{leadId:d.id,source:a.source,adId:a.adId,verified:true}:null;
  parts.push({proof,acquisition});
 }
 const partial=parts.some(r=>r.proof.partial),callsMissing=parts.filter(r=>!r.proof.complete).length;
 const saleRows=parts.flatMap(r=>r.proof.saleRows),orderRows=parts.flatMap(r=>r.proof.orderRows),sources=partial?null:sourceReport(parts.map(r=>r.proof.lead),saleRows,parts.flatMap(r=>r.acquisition?[r.acquisition]:[]),orderRows);
 const verifiedAds=Array.from(new Set(parts.flatMap(r=>r.acquisition?.adId?[r.acquisition.adId]:[]))).map(adId=>{
  const selected=parts.filter(r=>r.acquisition?.adId===adId),sales=selected.flatMap(r=>r.proof.saleRows).filter(s=>s.completed);
  let gross:number|null=0;for(const s of sales){if(s.grossPaise===null||gross===null||!Number.isSafeInteger(gross+s.grossPaise)){gross=null;break;}gross+=s.grossPaise;}
  return {adId,leads:selected.length,verifiedWon:selected.filter(r=>r.proof.status==='won').length,completedInvoices:sales.length,grossBilledPaise:gross,spendPaise:null,grossRoas:null};
 });
 const dist=CRM_STATUS_BUCKETS.map(status=>({status,count:parts.filter(r=>r.proof.status===status).length}));
 let callers:unknown=null,callWarning='';
 if(i.report==='crm'){
  // Include next day recording window to capture real manual start date and
  // filter orphan/archived/non-WhatsApp parent leads exactly as current CRM.
  const activityCap=Math.min(1200,Math.floor(budget.remaining/2)-1);
  if(activityCap<1)callWarning='Call activity unavailable within the current bounded read budget.';
  else{
   reserveBiQueries(budget,1,'crmCallActivity');const q=await tx.get(db.collectionGroup('activities').where('type','==','call').where('createdAt','>=',Timestamp.fromMillis(first)).where('createdAt','<',Timestamp.fromMillis(after+86400000)).orderBy('createdAt','asc').select('type','createdAt','createdBy','provider','timingVersion','leadId','staffId','startedAt','outcome','connectedReported','talkDurationSeconds').limit(activityCap+1));
   consume(budget,'crmCallActivity',Math.max(1,q.size));
   if(q.size>activityCap)callWarning='Call activity exceeds bounded coverage; shorten date range.';
   else{
    const decoded=dedupeCalls(q.docs.map(callDoc).filter((c):c is CallEvidence=>c!==null)).filter(c=>callWorkAt(c)>=first&&callWorkAt(c)<after),ids=[...new Set(decoded.map(c=>c.leadId))],live=new Set<string>();
    for(let j=0;j<ids.length;j+=100){const batch=ids.slice(j,j+100);reserveBiQueries(budget,1,'crmCallParent');consume(budget,'crmCallParent',batch.length);const check=await tx.getAll(...batch.map(id=>db.doc('leads/'+id)),{fieldMask:['source','leadNo']});for(const d of check)if(isWhatsAppLead(d.data()))live.add(d.id);}
    const eligible=decoded.filter(c=>live.has(c.leadId)),slots=new Map<string,CallEvidence[]>();
    for(const c of eligible){const day=new Date(callWorkAt(c)+19800000).toISOString().slice(0,10),rows=slots.get(day)??[];rows.push(c);slots.set(day,rows);}
    callers={callCount:eligible.length,excludedInvalidOrArchived:q.size-eligible.length,byDayHour:[...slots].flatMap(([day,calls])=>hourlyLeaderboard(calls).map(r=>({day,hour:r.hour,staffKey:siteStaffKey(r.staffId),attempts:r.attempts,manualReportedConnected:r.manualReportedConnected,providerVerifiedConnected:r.providerVerifiedConnected,connectionUnknown:r.connectionUnknown,manualTalkSeconds:r.manualTalkSeconds,knownTalkAttempts:r.knownTalkAttempts,unknownTalkAttempts:r.unknownTalkAttempts}))),basis:'validated call start time or server recorded time; staff IDs pseudonymized; manual outcomes do not establish carrier connection'};
   }
  }
 }
 const warnings=[...(callsMissing?['One or more lead histories cannot be fully validated.']:[]),...(partial?['One or more sales or order link sets exceeded safe coverage. Won/revenue ratios withheld.']:[]),...(callWarning?[callWarning]:[]),'No Meta spend fetched in this read-only report. Join only exact ad ID and matching completed cohort dates with independently authorized read-only provider report.'];
 return {state:'provisional',warnings,data:{leadCohortCount:leads.length,distribution:dist,verifiedWon:partial?null:parts.filter(r=>r.proof.status==='won').length,wonRate:partial||!leads.length?null:parts.filter(r=>r.proof.status==='won').length/leads.length,sources:sources?.map(s=>({source:s.source,leads:s.leads,won:s.won,confirmedRequests:s.confirmedRequests,completedInvoices:s.completedInvoices,grossBilledPaise:s.grossPaise,unknownAmountInvoices:s.unknownAmountInvoices,spendPaise:null,grossRoas:null}))??null,verifiedAds:partial?null:verifiedAds,callers,unverifiedAcquisitionCount:parts.filter(r=>!r.acquisition).length,basis:'WhatsApp-only created lead cohort; current status and exact linked completed invoices, not necessarily sales billed in cohort interval; gross billed not cash or contribution profit'}};
}
