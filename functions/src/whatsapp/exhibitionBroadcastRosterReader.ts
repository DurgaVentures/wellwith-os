/** Real protected Firestore counts source. Read-only snapshot, owner checked
 * before/inside/after. No consent writes, provider or phone/name outputs. */
import {createHash} from 'node:crypto';
import {previewLegacyAlias,type LegacyAliasReview} from './exhibitionBroadcastLegacyAlias.js';
import {type Firestore,type DocumentSnapshot,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {LEGACY_POS_EVENT_ID,type EventSnapshot,type RosterRow} from './exhibitionInstallAudiencePreviewPlan.js';
import {MAX_CRM_ROSTER,MAX_CRM_EVENT_SOURCE,MAX_CRM_SOURCE_TOTAL,prepareCrmExhibitionRosterMembers,type CrmRosterRow} from './exhibitionBroadcastRosterCounts.js';
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const rev=(d:DocumentSnapshot)=>d.updateTime?hash(d.id+':'+d.updateTime.seconds+':'+d.updateTime.nanoseconds):'';
const safe=(v:unknown)=>typeof v==='string'?v:'';
const owner=(d:any)=>d?.status==='active'&&['owner','super_admin'].includes(d.role);
const allowedId=(v:unknown):v is string=>typeof v==='string'&&(/^[A-Za-z0-9_-]{1,150}$/.test(v)&&!/^__.*__$/.test(v)||v===LEGACY_POS_EVENT_ID);
const held=(reason:string)=>({state:'review_required' as const,reason,marketingEligible:0,sendEnabled:false,phonesExposed:false});
function actualCaptureDate(value:any){try{if(typeof value?.toMillis!=='function')return '';const ms=value.toMillis();return Number.isFinite(ms)?new Date(ms+19800000).toISOString().slice(0,10):'';}catch{return '';}}
function row(source:RosterRow['source'],d:any,id:string):RosterRow&{actualDate?:string}{
 if(source==='capture')return {source,actualDate:actualCaptureDate(d.createdAt),eventId:safe(d.exhibitionId),customerId:safe(d.customerId),mobile:safe(d.mobile),mobileNormalized:safe(d.mobileNormalized),eventName:safe(d.exhibitionName),location:safe(d.exhibitionLocation),startDate:safe(d.exhibitionStartDate),endDate:safe(d.exhibitionEndDate)};
 if(source==='sale')return {source,actualDate:safe(d.saleDate),eventId:safe(d.exhibitionId),customerId:safe(d.customerId),mobile:safe(d.customerMobile),eventName:safe(d.exhibitionName),venue:safe(d.exhibitionVenue),city:safe(d.exhibitionCity),startDate:safe(d.exhibitionStartDate),endDate:safe(d.exhibitionEndDate),status:safe(d.status),channel:safe(d.channel)};
 return {source,eventId:safe(d.acquisitionEventId),customerId:id,mobile:safe(d.mobile),mobileNormalized:safe(d.mobileNormalized),eventName:safe(d.acquisitionEventName),city:safe(d.acquisitionEventCity),status:safe(d.status)};
}
export type RosterManifest={audience:'exhibitions_all'|'exhibitions_selected';events:{id:string;revision:string}[]};
export async function readCrmExhibitionRosterSnapshot(db:Firestore,tx:Transaction,uid:string,input:RosterManifest,includeNames=false,aliasReview?:LegacyAliasReview,useAliasMembers=false){
 if(!input||!['exhibitions_all','exhibitions_selected'].includes(input.audience)||!Array.isArray(input.events)||input.events.length<1||input.events.length>51||input.events.some(e=>!allowedId(e?.id)||!(/^[a-f0-9]{64}$/).test(e.revision))||new Set(input.events.map(e=>e.id)).size!==input.events.length)return {counts:held('exact_event_manifest_required'),members:[],events:[]};
 const actor=db.doc('users/'+uid);
 {
  const [profile,events,settings,customers]=await Promise.all([tx.get(actor),tx.get(db.collection('exhibitionEvents').limit(51)),tx.get(db.doc('businessSettings/invoice')),tx.get(db.collection('customers').select(...(includeNames?['name']:[]),'mobile','mobileNormalized','alternateMobile','crmSegmentChannel','acquisitionChannel','acquisitionSource','type','lastInvoiceNo','status').limit(MAX_CRM_ROSTER+1))]);
  if(!owner(profile.data()))throw new HttpsError('permission-denied','Owner authorization changed.');
  if(events.size>50||customers.size>MAX_CRM_ROSTER)return {counts:held('source_cap'),members:[],events:[]};
  const e:EventSnapshot[]=events.docs.map(d=>({id:d.id,eventName:safe(d.get('eventName')),venue:safe(d.get('venue')),city:safe(d.get('city')),startDate:safe(d.get('startDate')),endDate:safe(d.get('endDate')),revision:rev(d)}));
  const l=settings.get('activeExhibition');if(l?.enabled===true)e.push({id:LEGACY_POS_EVENT_ID,eventName:safe(l.name),venue:safe(l.venue),city:safe(l.city),startDate:safe(l.startDate),endDate:safe(l.endDate),revision:rev(settings)});
  const selected=e.filter(x=>input.events.some(i=>i.id===x.id&&i.revision===x.revision));
  if(selected.length!==input.events.length||input.audience==='exhibitions_all'&&selected.length!==e.length)return {counts:held('event_manifest_changed'),members:[],events:[]};
  const rows:(RosterRow&{actualDate?:string;sourceRevision?:string;sourcePath?:string})[]=[];
  for(const event of selected)for(const source of ['capture','sale','acquisition'] as const){
   const coll=source==='capture'?'exhibitionCaptures':source==='sale'?'sales':'customers',field=source==='acquisition'?'acquisitionEventId':'exhibitionId';
   const fields=source==='capture'?[field,'customerId','mobile','mobileNormalized','exhibitionName','exhibitionLocation','exhibitionStartDate','exhibitionEndDate',...(aliasReview?['createdAt']:[])]:source==='sale'?[field,'customerId','customerMobile','exhibitionName','exhibitionVenue','exhibitionCity','exhibitionStartDate','exhibitionEndDate','status','channel',...(aliasReview?['saleDate']:[])]:[field,'mobile','mobileNormalized','acquisitionEventName','acquisitionEventCity','status'];
   const snap=await tx.get(db.collection(coll).where(field,'==',event.id).select(...fields).limit(MAX_CRM_EVENT_SOURCE+1));
   if(snap.size>MAX_CRM_EVENT_SOURCE||rows.length+snap.size>MAX_CRM_SOURCE_TOTAL)return {counts:held('source_cap'),members:[],events:[]};
   rows.push(...snap.docs.map(d=>({...row(source,d.data(),d.id),...(aliasReview||useAliasMembers?{sourceRevision:rev(d),sourcePath:d.ref.path}:{})})));
  }
  const roster=customers.docs.map(d=>({id:d.id,...d.data()} as CrmRosterRow));
  const normal={...prepareCrmExhibitionRosterMembers(roster,selected,rows,true),events:selected};
  if(!aliasReview)return normal;
  let privateAlias:typeof normal|undefined;
  const alias=previewLegacyAlias(roster,selected,rows,aliasReview,useAliasMembers?(candidate,canonical,bindings)=>{privateAlias={...candidate,events:canonical,members:candidate.members.map(m=>{const b=bindings.get(m.eventId+':'+m.customerId+':'+m.mobile);return {...m,...(b?{rosterBinding:b.digest,rosterBindingSources:b.sources}:{})};})};}:undefined);
  return {...(useAliasMembers&&privateAlias?privateAlias:normal),alias};
 }

}

export async function readCrmExhibitionRosterCounts(db:Firestore,uid:string,input:RosterManifest){
 const requireOwner=async()=>{if(!owner((await db.doc('users/'+uid).get()).data()))throw new HttpsError('permission-denied','Active Owner or Super Admin only.');};await requireOwner();
 const result=await db.runTransaction(tx=>readCrmExhibitionRosterSnapshot(db,tx,uid,input),{readOnly:true});await requireOwner();return result.counts;
}

export async function readCrmLegacyAliasReview(db:Firestore,uid:string,input:RosterManifest,review:LegacyAliasReview){
 const result=await db.runTransaction(tx=>readCrmExhibitionRosterSnapshot(db,tx,uid,input,false,review),{readOnly:true});
 return ('alias' in result?result.alias:undefined)??held('exact_event_manifest_required');
}
