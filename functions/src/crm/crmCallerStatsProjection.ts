import {createHash} from 'node:crypto';
import {FieldValue,Timestamp,getFirestore,type Firestore,type DocumentData} from 'firebase-admin/firestore';
import {onDocumentWritten} from 'firebase-functions/v2/firestore';
import {callConnection,callWorkAt,manualTalkSeconds,isWhatsAppLead,saleChannels,type CallEvidence} from './crmReportingModel.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const timestamp=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const metrics=['attempts','reportedConnected','unknownConnection','manualTalkSeconds','knownTalkAttempts','unknownTalkAttempts','orders','grossPaise','unknownGrossOrders'] as const;
type Metric=typeof metrics[number];
type Counts=Record<Metric,number>;
type Contribution={day:string;hour:string;staffUid:string|null;counts:Counts};
const zeros=():Counts=>({attempts:0,reportedConnected:0,unknownConnection:0,manualTalkSeconds:0,knownTalkAttempts:0,unknownTalkAttempts:0,orders:0,grossPaise:0,unknownGrossOrders:0});
function slot(at:number,staffUid:string|null,counts:Counts):Contribution{
 const local=new Date(at+19800000).toISOString();
 return {day:local.slice(0,10),hour:local.slice(11,13),staffUid,counts};
}
const safePaise=(v:unknown)=>{if(typeof v!=='number'||!Number.isFinite(v)||v<0)return null;const n=Math.round(v*100);return Number.isSafeInteger(n)&&Math.abs(n-v*100)<0.00001?n:null;};
export function callerContribution(kind:'activity'|'sale',sourcePath:string,d:DocumentData|undefined):Contribution|null{
 if(!d)return null;
 if(kind==='activity'){
  const parts=sourcePath.split('/');
  const at=timestamp(d.createdAt);
  if(parts.length!==4||parts[0]!=='leads'||parts[2]!=='activities'||d.type!=='call'||at===null)return null;
  const c:CallEvidence={key:sourcePath,leadId:parts[1],staffId:validId(d.createdBy)?d.createdBy:null,staffName:'',recordedAtMs:at,...(d.provider==='manual'&&d.timingVersion===1&&d.leadId===parts[1]&&d.staffId===d.createdBy&&timestamp(d.startedAt)!==null?{manualStartedAtMs:timestamp(d.startedAt)!}:{}),outcome:typeof d.outcome==='string'?d.outcome:'',provider:typeof d.provider==='string'?d.provider:null,connectedReported:typeof d.connectedReported==='boolean'?d.connectedReported:null,talkSeconds:Number.isSafeInteger(d.talkDurationSeconds)?d.talkDurationSeconds:null};
  const conn=callConnection(c),talk=manualTalkSeconds(c),counts=zeros();counts.attempts=1;counts.reportedConnected=conn==='reported'?1:0;counts.unknownConnection=conn==='unknown'?1:0;counts.manualTalkSeconds=talk??0;counts.knownTalkAttempts=talk===null?0:1;counts.unknownTalkAttempts=talk===null?1:0;
  return slot(callWorkAt(c),c.staffId,counts);
 }
 if(!/^sales\/[^/]+$/.test(sourcePath)||d.status!=='completed'||!saleChannels.has(d.channel)||d.source!=='crm'||timestamp(d.sourceLeadAttributionCapturedAt)===null||!validId(d.sourceLeadId))return null;
 const at=timestamp(d.createdAt)??timestamp(d.completedAt);
 if(at===null)return null;
 const value=safePaise(d.total),counts=zeros();
 counts.orders=1;counts.grossPaise=value??0;counts.unknownGrossOrders=value===null?1:0;
 return slot(at,validId(d.sourceLeadAssignedToUid)?d.sourceLeadAssignedToUid:null,counts);
}
function aggregateKey(v:Contribution){return hash(JSON.stringify([v.day,v.staffUid]));}
function normalizedCounts(v:unknown):Counts{
 if(v===undefined)return zeros();
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('CRM caller stat counts need reconciliation');
 const x=v as Record<string,unknown>,out=zeros();
 for(const k of metrics){if(!Number.isSafeInteger(x[k])||Number(x[k])<0)throw Error('CRM caller stat counts need reconciliation');out[k]=Number(x[k]);}
 return out;
}
function applyDelta(base:Counts,delta:Counts,sign:1|-1):Counts{
 const out=zeros();
 for(const k of metrics){const n=base[k]+delta[k]*sign;if(!Number.isSafeInteger(n)||n<0)throw Error('CRM caller stat count underflow or overflow');out[k]=n;}
 return out;
}
function readContribution(v:unknown):Contribution|null{
 if(v===null||v===undefined)return null;
 const x=v as Contribution;
 if(typeof x.day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x.day)||typeof x.hour!=='string'||!/^([01]\d|2[0-3])$/.test(x.hour)||x.staffUid!==null&&!validId(x.staffUid))throw Error('CRM caller stat receipt needs reconciliation');
 return {...x,counts:normalizedCounts(x.counts)};
}
/**
 * Re-read canonical current source inside transaction, never trust event ordering.
 * One contribution per exact immutable source path and one append-only revision
 * per observed source updateTime. A cancelled/corrected/deleted sale reverses
 * its prior contribution, never adds a second order. No source writes.
 * This projection has no historical backfill; reports remain canonical-read
 * until a separately reviewed coverage/reconciliation process is complete.
 */
export async function reconcileCallerStatSource(db:Firestore,kind:'activity'|'sale',path:string){
 if(kind==='activity'&&!/^leads\/[^/]+\/activities\/[^/]+$/.test(path)||kind==='sale'&&!/^sales\/[^/]+$/.test(path))throw Error('Invalid CRM reporting source');
 const source=db.doc(path),receiptKey=hash(kind+'\n'+path),receipt=db.doc('crmCallerStatContributions/'+receiptKey);
 return db.runTransaction(async tx=>{
  const [snap,prior]=await Promise.all([tx.get(source),tx.get(receipt)]);
  if(prior.exists&&(prior.get('sourcePath')!==path||prior.get('kind')!==kind))throw Error('CRM caller stat receipt identity mismatch');
  const previous=readContribution(prior.get('contribution'));
  let current=callerContribution(kind,path,snap.data());
  if(current){const leadId=kind==='sale'?snap.get('sourceLeadId'):path.split('/')[1];
   if(!validId(leadId))current=null;
   else {const parent=await tx.get(db.doc('leads/'+leadId));if(!isWhatsAppLead(parent.data())||kind==='sale'&&snap.get('sourceLeadNo')!==parent.get('leadNo'))current=null;}
  }
  if(!snap.exists&&!prior.exists||!prior.exists&&!current)return {changed:false};
  const previousVersion=prior.get('sourceVersion')??'missing';
  const sourceVersion=snap.exists&&snap.updateTime?snap.updateTime.seconds+':'+snap.updateTime.nanoseconds:'deleted:'+String(previousVersion).replace(/^deleted:/,'');
  const fingerprint=hash(JSON.stringify([sourceVersion,current]));
  if(prior.get('fingerprint')===fingerprint)return {changed:false};
  const changed=JSON.stringify(previous)!==JSON.stringify(current);
  const keys=new Map<string,Contribution>();
  if(changed){if(previous)keys.set(aggregateKey(previous),previous);if(current)keys.set(aggregateKey(current),current);}
  const aggs=await Promise.all([...keys].map(async([id,v])=>({id,v,ref:db.doc('crmCallerStats/'+id),snapshot:await tx.get(db.doc('crmCallerStats/'+id))})));
  const revision=db.doc('crmCallerStatContributionRevisions/'+hash(receiptKey+'\n'+sourceVersion+'\n'+fingerprint));
  const revisionSnap=await tx.get(revision);
  if(revisionSnap.exists)throw Error('CRM caller stat revision exists without matching current receipt');
  const stamp=FieldValue.serverTimestamp();
  for(const a of aggs){
   const d=a.snapshot.data();
   if(d&&(d.day!==a.v.day||d.staffUid!==a.v.staffUid||d.version!==1))throw Error('CRM caller stat aggregate identity mismatch');
   let total=normalizedCounts(d?.total);
   const hourMap:Record<string,Counts>={};
   if(d?.hours!==undefined){
    if(typeof d.hours!=='object'||!d.hours||Array.isArray(d.hours))throw Error('CRM caller stat hour map needs reconciliation');
    for(const [h,c] of Object.entries(d.hours)){if(!/^([01]\d|2[0-3])$/.test(h))throw Error('CRM caller stat hour key invalid');hourMap[h]=normalizedCounts(c);}
   }
   if(previous&&aggregateKey(previous)===a.id){total=applyDelta(total,previous.counts,-1);hourMap[previous.hour]=applyDelta(hourMap[previous.hour]??zeros(),previous.counts,-1);}
   if(current&&aggregateKey(current)===a.id){total=applyDelta(total,current.counts,1);hourMap[current.hour]=applyDelta(hourMap[current.hour]??zeros(),current.counts,1);}
   tx.set(a.ref,{version:1,day:a.v.day,staffUid:a.v.staffUid,total,hours:hourMap,updatedAt:stamp});
  }
  tx.set(receipt,{version:1,kind,sourcePath:path,sourceVersion,fingerprint,contribution:current,updatedAt:stamp});
  tx.create(revision,{version:1,kind,sourcePath:path,sourceVersion,previous,current,fingerprint,observedAt:stamp});
  return {changed};
 });
}
const options={region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com',retry:true} as const;
export const projectCrmCallerActivity=onDocumentWritten({...options,document:'leads/{leadId}/activities/{activityId}'},async event=>{
 await reconcileCallerStatSource(getFirestore(),'activity','leads/'+event.params.leadId+'/activities/'+event.params.activityId);
});
export const projectCrmCallerSale=onDocumentWritten({...options,document:'sales/{saleId}'},async event=>{
 await reconcileCallerStatSource(getFirestore(),'sale','sales/'+event.params.saleId);
});

