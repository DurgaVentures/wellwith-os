import { Timestamp, type Firestore, type Transaction, type DocumentData, type DocumentSnapshot } from 'firebase-admin/firestore';
import { indiaAttendanceClock } from '../hr/attendanceSites.js';
import {activeCallerRole,type CallerRoster} from '../crm/crmCallerRoster.js';
import {CRM_OPEN_STAGES} from '../crm/crmTelecallingSchema.js';

export const PRESENT_ROUTING_MODE='present_round_robin' as const;
const MAX_TELECALLERS=50;
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():NaN;
const exactTimestamp=(v:unknown,day:string,now:number)=>{const value=millis(v);return Number.isFinite(value)&&value<=now&&indiaAttendanceClock(new Date(value)).date===day;};
export type PresentRoutingDecision={day:string;uid:string;name:string;reason:'assigned'|'no_present_staff'|'pool_limit'|'day_changed'};

// Recheck immediately before lead writes after any intervening awaited reads.
export function currentDayRouting(decision:PresentRoutingDecision):PresentRoutingDecision{
 const day=indiaAttendanceClock().date;
 return decision.day===day?decision:{day,uid:'',name:'',reason:'day_changed'};
}

/** Read only: all eligibility evidence is read through the same inbound transaction.
 * No access to coordinates beyond consistent identity, and no presence inferred from users or schedule. */
export async function selectPresentTelecaller(db:Firestore,tx:Transaction,state:DocumentData,now:Date,excludeUid?:string,preferLeastOpen=false,roster?:CallerRoster):Promise<PresentRoutingDecision>{
 const day=indiaAttendanceClock(now).date, stamp=now.getTime();
 const empty=(reason:PresentRoutingDecision['reason']):PresentRoutingDecision=>{
  const currentDay=indiaAttendanceClock().date;
  return {day:currentDay,uid:'',name:'',reason:currentDay===day?reason:'day_changed'};
 };
 const explicit=roster?.kind==='configured',byUid=new Map(explicit?roster.entries.map(x=>[x.uid,x]):[]);
 if(roster?.kind==='invalid')return empty('no_present_staff');
 let valid:DocumentSnapshot[];
 if(explicit){
  const chosen=roster.entries.filter(x=>x.available);if(!chosen.length)return empty('no_present_staff');
  valid=(await tx.getAll(...chosen.map(x=>db.doc('users/'+x.uid)))).filter(doc=>validId(doc.id)&&activeCallerRole(doc.data()));
 }else{
  const candidates=await tx.get(db.collection('users').where('role','==','telecaller').where('status','==','active').limit(MAX_TELECALLERS+1));
  if(candidates.size>MAX_TELECALLERS)return empty('pool_limit');
  valid=candidates.docs.filter(doc=>validId(doc.id)&&doc.data()?.role==='telecaller'&&doc.data()?.status==='active');
 }
 if(!valid.length)return empty('no_present_staff');
 const suffix=day.replaceAll('-','');
 const refs=valid.flatMap(doc=>[db.doc('staffAttendanceProfiles/'+doc.id),db.doc('staffShiftSessions/'+doc.id+'_'+suffix),db.doc('staffLunchSessions/'+doc.id+'_'+suffix)]);
 const evidence=await tx.getAll(...refs);
 const staffByUid=new Map<string,DocumentSnapshot>(evidence.map(s=>[s.ref.path,s]));
 const employeeCounts=new Map<string,number>();
 for(const doc of valid){const e=staffByUid.get('staffAttendanceProfiles/'+doc.id)?.data();if(e?.status==='active'&&validId(e.employeeId))employeeCounts.set(e.employeeId,(employeeCounts.get(e.employeeId)??0)+1);}
 const eligible=valid.flatMap(doc=>{
  if(doc.id===excludeUid)return [];
  const uid=doc.id,profile=staffByUid.get('staffAttendanceProfiles/'+uid)?.data(),shift=staffByUid.get('staffShiftSessions/'+uid+'_'+suffix)?.data(),lunch=staffByUid.get('staffLunchSessions/'+uid+'_'+suffix)?.data(),employee=profile?.employeeId;
  if(profile?.status!=='active'||!validId(employee)||employeeCounts.get(employee)!==1||!shift||shift.staffUid!==uid||shift.employeeId!==employee||shift.date!==day||shift.status!=='checked_in'||!exactTimestamp(shift.checkInAt,day,stamp)||shift.checkOutAt!=null)return [];
  // GPS-exempt punch is still a trusted staff session. When required, require recorded site and coordinates, not live or historical GPS inference.
  if(profile.gpsRequired!==false&&(!shift.checkInSite||typeof shift.checkInSite.siteName!=='string'||!shift.checkInSite.siteName||!shift.checkInLocation||!Number.isFinite(shift.checkInLocation.latitude)||!Number.isFinite(shift.checkInLocation.longitude)||!Number.isFinite(shift.checkInLocation.accuracy)||shift.checkInLocation.accuracy<0||shift.checkInLocation.accuracy>100))return [];
  if(explicit&&shift.checkInSite?.siteId==='exhibition'&&!byUid.get(uid)?.allowExhibition)return [];
  if(lunch){if(lunch.staffUid!==uid||lunch.employeeId!==employee||lunch.date!==day||lunch.status!=='completed'||!exactTimestamp(lunch.lunchStartedAt,day,stamp)||!exactTimestamp(lunch.lunchEndedAt,day,stamp)||millis(lunch.lunchEndedAt)<millis(lunch.lunchStartedAt))return [];}
  return [{uid,name:String(doc.data()?.displayName||doc.data()?.name||'Telecaller').slice(0,200)}];
 }).sort((a,b)=>a.uid===b.uid?0:a.uid<b.uid?-1:1);
 if(indiaAttendanceClock().date!==day)return empty('day_changed');
 if(!eligible.length)return empty('no_present_staff');
 // Optional owner-enabled enhanced balancing. When OFF, existing inbound and stale routing use cyclic RR.
 // Count exact open stages transactionally (no downloaded lead documents or second cursor).
 // Three equality filters per eligible caller allow existing single-field index merging.
 // The bounded pool/count must be complete; never choose from an incomplete workload.
 let pool=eligible;
 if(!explicit&&preferLeastOpen&&eligible.length>1){
  if(eligible.length>10)return empty('pool_limit');
  const loads=await Promise.all(eligible.map(async staff=>{
   const counts=await Promise.all(CRM_OPEN_STAGES.map(stage=>tx.get(db.collection('leads').where('assignedToUid','==',staff.uid).where('stage','==',stage).limit(1001).count())));
   const values=counts.map(c=>c.data().count);return {staff,count:values.reduce((a,b)=>a+b,0),complete:values.every(v=>Number.isSafeInteger(v)&&v>=0&&v<=1000)&&values.reduce((a,b)=>a+b,0)<=1000};
  }));
  if(loads.some(x=>!x.complete))return empty('pool_limit');
  const least=Math.min(...loads.map(x=>x.count));pool=loads.filter(x=>x.count===least).map(x=>x.staff);
 }
 const prior=state.routingCursorDay===day&&validId(state.routingCursorUid)?state.routingCursorUid:'';
 const chosen=pool.find(x=>x.uid>prior)??pool[0];
 return {day,...chosen,reason:'assigned'};
}
