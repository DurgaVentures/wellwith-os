/** Complete bounded, role-scoped Call Now priority view.
 * No writes, no provider calls, no cached or private proof in response. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type DocumentSnapshot,type Query,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {inspectCheckoutPriority} from './crmCheckoutPriorityEvidence.js';
import {compareCheckoutPriorityQueue,type CheckoutLeadPriority,type CheckoutPriorityView} from './crmCheckoutPriorityModel.js';
const ROLES=['owner','super_admin','manager','marketing','cashier','telecaller'],OPEN=['new','contacted','follow_up'],PAGE=25,LIMIT=200,TTL=5*60000;
const hash=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex'),ms=(v:unknown)=>v instanceof Timestamp?v.toMillis():null;
const text=(v:unknown,max=150)=>typeof v==='string'?v.slice(0,max):'';
const id=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const day=(n:number)=>new Date(n+19800000).toISOString().slice(0,10);
type ViewScope='all'|'mine';type Filter='all'|CheckoutLeadPriority;
type Cursor={asOf:number;offset:number;digest:string;scope:ViewScope;filter:Filter;actorDigest:string};
function scopeOf(role:string,scope:unknown):ViewScope{if(scope!=='all'&&scope!=='mine')throw new HttpsError('invalid-argument','Choose All or My leads.');if(scope==='all'&&!['owner','super_admin'].includes(role))throw new HttpsError('permission-denied','Assigned leads only.');return scope;}
function filterOf(v:unknown):Filter{if(v!=='all'&&![1,2,3,4,5].includes(v as number))throw new HttpsError('invalid-argument','Choose a call priority.');return v as Filter;}
function due(d:FirebaseFirestore.DocumentData,priority:CheckoutLeadPriority,now:number){
 const date=text(d.followUpDate,10),today=day(now),createdAtMs=ms(d.createdAt)??0,precise=d.followUpPrecision==='minute'&&ms(d.nextFollowUpAt)!==null&&day(ms(d.nextFollowUpAt)!)===date?ms(d.nextFollowUpAt):null;
 if(date&&(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(Date.parse(date)).toISOString().slice(0,10)!==date))return null;
 if(date&&date<today||precise!==null&&precise<now)return {dueTier:0 as const,dueAtMs:precise??Date.parse(date)-19800000,createdAtMs,autoEligible:true,dueLabel:'Overdue'};
 if(date===today)return {dueTier:1 as const,dueAtMs:precise??Date.parse(date)-19800000,createdAtMs,autoEligible:precise===null||precise<=now,dueLabel:precise!==null&&precise>now?'Due today · '+new Date(precise+19800000).toISOString().slice(11,16):'Due today'};
 if(!date&&d.stage==='new')return {dueTier:2 as const,dueAtMs:createdAtMs,createdAtMs,autoEligible:priority>2,dueLabel:'New'};
 if(priority<=2)return {dueTier:3 as const,dueAtMs:date?(precise??Date.parse(date)-19800000):createdAtMs,createdAtMs,autoEligible:false,dueLabel:date?'Scheduled '+date+(precise!==null?' · '+new Date(precise+19800000).toISOString().slice(11,16):''):'No callback scheduled'};
 return null;
}
function publicRow(s:DocumentSnapshot,v:CheckoutPriorityView,now:number){
 const d=s.data()!,schedule=due(d,v.priority,now);if(!schedule)return null;
 const manualPriority=d.priority==='high'||d.priority==='low'?d.priority as 'high'|'low':'normal' as const;
 return {id:s.id,leadNo:text(d.leadNo),name:text(d.name),mobile:text(d.mobile,20),alternateMobile:text(d.alternateMobile,20),source:'WhatsApp',interest:text(d.interest,200),stage:text(d.stage),priority:manualPriority,manualPriority,checkoutPriority:v.priority,nextCallReason:v.reason,priorityEvidenceAtMs:v.eventAtMs,assignedTo:text(d.assignedTo),assignedToUid:text(d.assignedToUid),followUpDate:text(d.followUpDate,10),nextFollowUpAtMs:ms(d.nextFollowUpAt),followUpPrecision:d.followUpPrecision==='minute'||d.followUpPrecision==='date'?d.followUpPrecision:null,lastCallOutcome:text(d.lastCallOutcome),callCount:Number.isSafeInteger(d.callCount)?d.callCount:0,...schedule};
}
const eligible=(d:FirebaseFirestore.DocumentData|undefined)=>!!d&&d.source==='WhatsApp'&&OPEN.includes(d.stage)&&typeof d.leadNo==='string'&&!d.leadNo.startsWith('PS-');
async function actor(db:Firestore,tx:Transaction,uid:string,claim:string){const p=(await tx.get(db.doc('users/'+uid))).data();if(!p||p.status!=='active'||p.role!==claim||!ROLES.includes(claim))throw new HttpsError('permission-denied','Refresh your CRM sign-in.');}
function parseCursor(v:unknown,scope:ViewScope,filter:Filter,uid:string,role:string,now:number){
 const actorDigest=hash(['priority-cursor-v1',uid,role,scope,filter]);
 if(v==null)return {asOf:now,offset:0,digest:'',scope,filter,actorDigest};
 const c=v as Cursor;if(!c||!Number.isSafeInteger(c.asOf)||c.asOf>now||now-c.asOf>TTL||!Number.isSafeInteger(c.offset)||c.offset<1||c.offset>LIMIT||c.scope!==scope||c.filter!==filter||c.actorDigest!==actorDigest||!/^[a-f0-9]{64}$/.test(c.digest))throw new HttpsError('failed-precondition','Priority queue changed. Refresh.');
 return c;
}
export async function readCrmCheckoutPriorityQueue(db:Firestore,uid:string,claim:string,input:{scope:unknown;filter:unknown;cursor?:unknown},now=Date.now()){
 const scope=scopeOf(claim,input.scope),filter=filterOf(input.filter),cursor=parseCursor(input.cursor,scope,filter,uid,claim,now);
 return db.runTransaction(async tx=>{
  await actor(db,tx,uid,claim);
  const base:Query=scope==='all'?db.collection('leads').where('source','==','WhatsApp'):db.collection('leads').where('assignedToUid','==',uid),all=await tx.get(base.limit(LIMIT+1));
  if(all.size>LIMIT)return {complete:false,reason:'bounded_priority_limit',rows:[],counts:null,nextCursor:null};
  const candidates=all.docs.filter(x=>eligible(x.data())),rows:NonNullable<ReturnType<typeof publicRow>>[]=[],counts={1:0,2:0,3:0,4:0,5:0},held={evidence:0,assignment:0,blockedOrSettled:0};
  for(let i=0;i<candidates.length;i+=8){for(const item of await Promise.all(candidates.slice(i,i+8).map(async s=>({s,review:await inspectCheckoutPriority(db,tx,s.id,s.data(),now)})))){
   const {s,review}=item;if(!review.linked){held.assignment++;continue;}if(review.held){held.evidence++;continue;}if(!review.view){held.blockedOrSettled++;continue;}const row=publicRow(s,review.view,cursor.asOf);if(row){rows.push(row);counts[row.checkoutPriority]++;}
  }}
  rows.sort((a,b)=>compareCheckoutPriorityQueue({...a,priority:a.checkoutPriority},{...b,priority:b.checkoutPriority}));
  const selected=filter==='all'?rows:rows.filter(x=>x.checkoutPriority===filter),digest=hash([rows.map(x=>[x.id,x.checkoutPriority,x.nextCallReason,x.priorityEvidenceAtMs,x.dueTier,x.dueAtMs,x.assignedToUid,x.mobile,x.alternateMobile,x.stage]),counts,held]);
  if(cursor.offset&&cursor.digest!==digest)throw new HttpsError('failed-precondition','Priority queue changed. Refresh.');
  const page=selected.slice(cursor.offset,cursor.offset+PAGE),next=cursor.offset+page.length,allWa=all.docs.filter(x=>x.get('source')==='WhatsApp');
  return {complete:true,rows:page,counts,held,totalLeadRecords:allWa.length,convertedLeadStatusRecords:allWa.filter(x=>x.get('stage')==='converted').length,nextCursor:next<selected.length?{...cursor,digest,offset:next}:null,asOf:cursor.asOf};
 },{readOnly:true});
}
/** Recheck one exact row before dial or Save & Next; never trust stale UI
 * assignment, customer block, or old pending-payment reason. */
export async function readCrmPriorityLead(db:Firestore,uid:string,claim:string,leadId:unknown,now=Date.now()){
 if(!id(leadId))throw new HttpsError('invalid-argument','Choose a lead.');
 return db.runTransaction(async tx=>{await actor(db,tx,uid,claim);const s=await tx.get(db.doc('leads/'+leadId)),d=s.data();if(!eligible(d)||!['owner','super_admin'].includes(claim)&&d!.assignedToUid!==uid)return {row:null};const review=await inspectCheckoutPriority(db,tx,s.id,d!,now);return {row:review.linked&&!review.held&&review.view?publicRow(s,review.view,now):null};},{readOnly:true});
}
