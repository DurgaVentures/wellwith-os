/** Derived, read-only membership for new one-time promised-link reviews only.
 * Never updates CRM or invoice records; no consent is inferred here. */
import {createHash} from 'node:crypto';
import {Timestamp,type Firestore,type Transaction,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {readCrmExhibitionRosterSnapshot,type RosterManifest} from './exhibitionBroadcastRosterReader.js';
import {MAX_CRM_ROSTER,type CrmRosterRow} from './exhibitionBroadcastRosterCounts.js';
import {planDatedExhibitionAudit} from './exhibitionDatedRosterAudit.js';
import {LEGACY_POS_EVENT_ID,type EventSnapshot} from './exhibitionInstallAudiencePreviewPlan.js';
import type {LegacyAliasReview} from './exhibitionBroadcastLegacyAlias.js';
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const version=(d:DocumentSnapshot)=>d.updateTime?createHash('sha256').update(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds).digest('hex'):'';
const safe=(x:unknown)=>typeof x==='string'?x:'';
const phone=(x:unknown)=>typeof x==='string'?x.replace(/\D/g,'').replace(/^91(?=\d{10}$)|^0(?=\d{10}$)/,''):'';
const owner=(p:any)=>p?.status==='active'&&['owner','super_admin'].includes(p.role);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const key=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(x)&&!/^__.*__$/.test(x);
const hold=(reason:string)=>({counts:{state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false},members:[],events:[]});
const asOf=()=>new Date(Date.now()+19800000).toISOString().slice(0,10);
export async function readDatedEventWindow(db:Firestore,tx:Transaction){
 const [events,settings]=await Promise.all([tx.get(db.collection('exhibitionEvents').select('eventName','venue','city','startDate','endDate').limit(51)),tx.get(db.doc('businessSettings/invoice'))]);
 if(events.size>50)return null;
 const rows:EventSnapshot[]=events.docs.map(d=>({id:d.id,revision:version(d),eventName:safe(d.get('eventName')),venue:safe(d.get('venue')),city:safe(d.get('city')),startDate:safe(d.get('startDate')),endDate:safe(d.get('endDate'))}));
 const l=settings.get('activeExhibition');if(l?.enabled===true)rows.push({id:LEGACY_POS_EVENT_ID,revision:version(settings),eventName:safe(l.name),venue:safe(l.venue),city:safe(l.city),startDate:safe(l.startDate),endDate:safe(l.endDate)});
 if(rows.some(e=>!hex(e.revision)))return null;
 return {events:rows,digest:hash(rows.map(e=>[e.id,e.revision]).sort((a,b)=>a[0].localeCompare(b[0])))};
}
type Member={customerId:string;name:string;mobile:string;eventId:string;eventRevision:string;active:boolean;membershipSource:{path:string;revision:string};rosterBinding:string;rosterBindingSources:{path:string;revision:string}[];datedWindowDigest:string};
type DatedInput={manifest:RosterManifest;aliasReview?:LegacyAliasReview;datedRoster?:boolean};
export async function readPromisedDatedRoster(db:Firestore,tx:Transaction,uid:string,input:DatedInput){
 const base=await readCrmExhibitionRosterSnapshot(db,tx,uid,input.manifest,true,input.aliasReview,true);
 if(input.datedRoster!==true||base.counts.state!=='counts_only')return base;
 const global=await readDatedEventWindow(db,tx);if(!global)return hold('global_event_window_cap');
 const manifest:RosterManifest={audience:'exhibitions_all',events:global.events.map(e=>({id:e.id,revision:e.revision}))};
 // Only previously unmatched canonical customers are derived, even if the
 // selected audience omits their existing explicit membership elsewhere.
 const full=input.manifest.audience==='exhibitions_all'?base:await readCrmExhibitionRosterSnapshot(db,tx,uid,manifest,false);
 if(full.counts.state!=='counts_only')return hold('global_roster_review_required');
 const [customers,sales]=await Promise.all([
  tx.get(db.collection('customers').select('name','mobile','mobileNormalized','alternateMobile','crmSegmentChannel','acquisitionChannel','acquisitionSource','type','lastInvoiceNo','status','acquisitionEventId','acquisitionEventName').limit(MAX_CRM_ROSTER+1)),
  tx.get(db.collection('sales').where('channel','==','exhibition').select('customerId','customerMobile','exhibitionId','exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate','saleDate','channel','transactionChannel','status','invoiceNo').limit(5001))]);
 if(customers.size>MAX_CRM_ROSTER||sales.size>5000)return hold('dated_source_cap');
 const candidates=new Map<string,{member:Member;bySource:Map<string,string>}>();
 const selected=new Set(base.events.filter(e=>e.id!==LEGACY_POS_EVENT_ID).map(e=>e.id));
 const roster=customers.docs.map(d=>({id:d.id,...d.data(),customerRevision:version(d)} as CrmRosterRow&{acquisitionEventId?:unknown;acquisitionEventName?:unknown;customerRevision?:string}));
 const rows=sales.docs.map(d=>({kind:'sale' as const,id:d.id,customerId:safe(d.get('customerId')),mobile:safe(d.get('customerMobile')),eventId:safe(d.get('exhibitionId')),date:safe(d.get('saleDate')),eventName:safe(d.get('exhibitionName')),venue:safe(d.get('exhibitionVenue')),city:safe(d.get('exhibitionCity')),startDate:safe(d.get('exhibitionStartDate')),endDate:safe(d.get('exhibitionEndDate')),channel:safe(d.get('channel')),transactionChannel:safe(d.get('transactionChannel')),status:safe(d.get('status')),invoiceNo:safe(d.get('invoiceNo')),sourceRevision:version(d)}));
 const audit=planDatedExhibitionAudit(roster,global.events,[...new Set([...full.members,...base.members].map(m=>m.customerId))],rows,asOf(),(c,r,e)=>{
  if(r.kind!=='sale'||r.customerId!==c.id||r.eventId||!key(r.id)||!hex(r.sourceRevision)||!hex(c.customerRevision)||c.acquisitionEventId!=null&&c.acquisitionEventId!==''||c.acquisitionEventName!==e.eventName||global.events.filter(x=>x.id!==LEGACY_POS_EVENT_ID&&x.eventName===e.eventName).length!==1||!selected.has(e.id))return;
  const n=phone(c.mobile),k=e.id+':'+c.id+':'+n;
  const old=candidates.get(k)??{member:{customerId:c.id,name:safe(c.name).slice(0,150),mobile:n,eventId:e.id,eventRevision:e.revision,active:true,membershipSource:{path:'customers/'+c.id,revision:c.customerRevision},rosterBinding:'',rosterBindingSources:[],datedWindowDigest:global.digest},bySource:new Map<string,string>()};
  old.bySource.set('sales/'+r.id,r.sourceRevision);candidates.set(k,old);
 });
 if(audit.state!=='dated_evidence_counts_only')return hold('dated_source_review_required');
 const add:Member[]=[];
 for(const {member,bySource} of candidates.values()){
  if(!bySource.size||bySource.size>20)continue;
  member.rosterBindingSources=[...bySource.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([path,revision])=>({path,revision}));
  member.rosterBinding=hash(['derived-exhibition-sale-date-v1',member.customerId,member.mobile,member.eventId,member.eventRevision,member.membershipSource,member.datedWindowDigest,member.rosterBindingSources]);
  add.push(member);
 }
 const combined=[...base.members,...add];
 if(combined.length>400)return hold('derived_roster_cap');
 const unique=new Set(combined.map(m=>m.customerId));
 const counts={...base.counts,exactAssignedCustomers:unique.size,eventAssignmentPending:Math.max(0,base.counts.crmExhibitionRows-unique.size),derivedDateCandidates:add.length,canonicalAssignedCustomers:base.counts.exactAssignedCustomers,perEvent:base.counts.perEvent.map(e=>({...e,exactAssignedCustomers:e.exactAssignedCustomers+add.filter(m=>m.eventId===e.eventId).length,derivedDateCandidates:add.filter(m=>m.eventId===e.eventId).length}))};
 return {...base,counts,members:combined};
}
export async function readPromisedDatedCounts(db:Firestore,uid:string,input:DatedInput){
 if(!owner((await db.doc('users/'+uid).get()).data()))throw new HttpsError('permission-denied','Owner authorization required.');
 const result=await db.runTransaction(tx=>readPromisedDatedRoster(db,tx,uid,input),{readOnly:true});
 if(!owner((await db.doc('users/'+uid).get()).data()))throw new HttpsError('permission-denied','Owner authorization changed.');
 return result.counts;
}
