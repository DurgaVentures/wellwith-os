/** Explicit visual-CRM caller roster policy.
 * Same trusted daily attendance evidence and same existing routing cursor.
 * Legacy absent roster delegates byte-for-byte to existing selector. The small
 * eligibility predicate is kept separately during the blocked legacy scheduler
 * deployment; consolidate it into attendanceRouting after scheduler recovery.
 * No new queue, cursor, state or lead writer. */
import {Timestamp,type Firestore,type Transaction,type DocumentData,type DocumentSnapshot} from 'firebase-admin/firestore';
import {indiaAttendanceClock} from '../hr/attendanceSites.js';
import {selectPresentTelecaller,type PresentRoutingDecision} from './attendanceRouting.js';
import {activeCallerRole,type CallerRoster} from '../crm/crmCallerRoster.js';
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const millis=(v:unknown)=>v instanceof Timestamp?v.toMillis():NaN;
const exactTimestamp=(v:unknown,day:string,now:number)=>{const value=millis(v);return Number.isFinite(value)&&value<=now&&indiaAttendanceClock(new Date(value)).date===day;};
export async function selectVisualRosterCaller(db:Firestore,tx:Transaction,state:DocumentData,now:Date,roster:CallerRoster,preferLeastOpen=false):Promise<PresentRoutingDecision>{
 if(roster.kind==='legacy')return selectPresentTelecaller(db,tx,state,now,undefined,preferLeastOpen);
 const day=indiaAttendanceClock(now).date,stamp=now.getTime(),empty=():PresentRoutingDecision=>{const current=indiaAttendanceClock().date;return {day:current,uid:'',name:'',reason:current===day?'no_present_staff':'day_changed'};};
 if(roster.kind==='invalid')return empty();
 const chosen=roster.entries.filter(x=>x.available);if(!chosen.length)return empty();const byUid=new Map(chosen.map(x=>[x.uid,x]));
 const valid=(await tx.getAll(...chosen.map(x=>db.doc('users/'+x.uid)))).filter(x=>validId(x.id)&&activeCallerRole(x.data()));if(!valid.length)return empty();
 const suffix=day.replaceAll('-',''),refs=valid.flatMap(doc=>[db.doc('staffAttendanceProfiles/'+doc.id),db.doc('staffShiftSessions/'+doc.id+'_'+suffix),db.doc('staffLunchSessions/'+doc.id+'_'+suffix)]),evidence=await tx.getAll(...refs);
 const staffByUid=new Map<string,DocumentSnapshot>(evidence.map(s=>[s.ref.path,s])),employeeCounts=new Map<string,number>();
 for(const doc of valid){const e=staffByUid.get('staffAttendanceProfiles/'+doc.id)?.data();if(e?.status==='active'&&validId(e.employeeId))employeeCounts.set(e.employeeId,(employeeCounts.get(e.employeeId)??0)+1);}
 const pool=valid.flatMap(doc=>{
  const uid=doc.id,profile=staffByUid.get('staffAttendanceProfiles/'+uid)?.data(),shift=staffByUid.get('staffShiftSessions/'+uid+'_'+suffix)?.data(),lunch=staffByUid.get('staffLunchSessions/'+uid+'_'+suffix)?.data(),employee=profile?.employeeId;
  if(profile?.status!=='active'||!validId(employee)||employeeCounts.get(employee)!==1||!shift||shift.staffUid!==uid||shift.employeeId!==employee||shift.date!==day||shift.status!=='checked_in'||!exactTimestamp(shift.checkInAt,day,stamp)||shift.checkOutAt!=null)return [];
  if(profile.gpsRequired!==false&&(!shift.checkInSite||typeof shift.checkInSite.siteName!=='string'||!shift.checkInSite.siteName||!shift.checkInLocation||!Number.isFinite(shift.checkInLocation.latitude)||!Number.isFinite(shift.checkInLocation.longitude)||!Number.isFinite(shift.checkInLocation.accuracy)||shift.checkInLocation.accuracy<0||shift.checkInLocation.accuracy>100))return [];
  if(shift.checkInSite?.siteId==='exhibition'&&!byUid.get(uid)?.allowExhibition)return [];
  if(lunch){if(lunch.staffUid!==uid||lunch.employeeId!==employee||lunch.date!==day||lunch.status!=='completed'||!exactTimestamp(lunch.lunchStartedAt,day,stamp)||!exactTimestamp(lunch.lunchEndedAt,day,stamp)||millis(lunch.lunchEndedAt)<millis(lunch.lunchStartedAt))return [];}
  return [{uid,name:String(doc.data()?.displayName||doc.data()?.name||'Telecaller').slice(0,200)}];
 }).sort((a,b)=>a.uid===b.uid?0:a.uid<b.uid?-1:1);
 if(indiaAttendanceClock().date!==day||!pool.length)return empty();
 const prior=state.routingCursorDay===day&&validId(state.routingCursorUid)?state.routingCursorUid:'',next=pool.find(x=>x.uid>prior)??pool[0];
 return {day,...next,reason:'assigned'};
}
