import {getFirestore,Timestamp,type Firestore,type DocumentSnapshot} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {requireStaffFeature} from '../administration/featureAccessPolicy.js';

const PAGE_SIZE=7;
const statuses=new Set(['Present','Half day','Paid leave','Unpaid leave','Absent','Weekly off','Holiday']);
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,150}$/.test(v);
const day=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
const hhmm=(v:unknown):v is string=>typeof v==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const time=(v:unknown):string|null=>v===''||v===undefined||v===null?'':hhmm(v)?v:null;
const rawTime=(v:unknown,date:string):string|null=>{
 if(v===undefined||v===null)return '';
 if(!(v instanceof Timestamp))return null;
 const iso=new Date(v.toMillis()+19800000).toISOString();
 return iso.slice(0,10)===date?iso.slice(11,16):null;
};
const mins=(v:string)=>Number(v.slice(0,2))*60+Number(v.slice(3,5));
type RecordRow={date:string;status:string;checkIn:string;checkOut:string;lunchStart:string;lunchEnd:string;netMinutes:number|null;source:string;needsReview:boolean};
function unresolved(date:string):RecordRow{return {date,status:'Review required',checkIn:'',checkOut:'',lunchStart:'',lunchEnd:'',netMinutes:null,source:'conflict',needsReview:true};}
function validSession(snap:DocumentSnapshot|undefined,employeeId:string,uid:string,date:string):boolean{
 return !snap||snap.id===uid+'_'+date.replaceAll('-','')&&snap.get('staffUid')===uid&&snap.get('employeeId')===employeeId&&snap.get('date')===date;
}
/** An effective manual attendance row wins only when unique and well formed.
 * Device records are read as evidence, never rewritten. Conflicts return no private details.
 */
export function effectiveOwnDay(date:string,employeeId:string,uid:string,manual:DocumentSnapshot[],shift:DocumentSnapshot[],lunch:DocumentSnapshot[],overlay:DocumentSnapshot[]):RecordRow {
 if([manual,shift,lunch,overlay].some(rows=>rows.length>1)||lunch.length&&overlay.length)return unresolved(date);
 const [a]=manual,[s]=shift,[l]=lunch,[h]=overlay;
 if(!validSession(s,employeeId,uid,date)||!validSession(l,employeeId,uid,date))return unresolved(date);
 const rawIn=rawTime(s?.get('checkInAt'),date),rawOut=rawTime(s?.get('checkOutAt'),date);
 if(s&&(rawIn===null||rawOut===null||!rawIn||!['checked_in','completed'].includes(s.get('status'))||s.get('status')==='completed'&&!rawOut||s.get('status')==='checked_in'&&!!rawOut||rawOut&&rawOut<rawIn))return unresolved(date);
 const checkIn=a?time(a.get('checkIn')):rawIn,checkOut=a?time(a.get('checkOut')):rawOut;
 const status=a?a.get('status'):s?'Present':'Not recorded';
 if(checkIn===null||checkOut===null||checkOut&&(!checkIn||checkOut<checkIn)||a&&!statuses.has(status))return unresolved(date);
 if(a&&!['Present','Half day'].includes(status)&&(checkIn||checkOut))return unresolved(date);
 if(h&&(h.id!=='historicalLunch_'+employeeId+'_'+date.replaceAll('-','')||h.get('source')!=='historical_manual'))return unresolved(date);
 const start=h?time(h.get('startTime')):rawTime(l?.get('lunchStartedAt'),date),end=h?time(h.get('endTime')):rawTime(l?.get('lunchEndedAt'),date);
 if(start===null||end===null||end&&(!start||end<start)||h&&(!start||!end||end===start)||l&&(!start||!['on_break','completed'].includes(l.get('status'))||l.get('status')==='completed'&&!end||l.get('status')==='on_break'&&!!end))return unresolved(date);
 if((start||end)&&(!checkIn||start<checkIn||checkOut&&end&&end>checkOut||!['Present','Half day'].includes(status)))return unresolved(date);
 const netMinutes=checkIn&&checkOut&&(!start||end)?mins(checkOut)-mins(checkIn)-(start&&end?mins(end)-mins(start):0):null;
 return {date,status,checkIn,checkOut,lunchStart:start,lunchEnd:end,netMinutes,source:a?(a.get('source')==='historical_manual'?'historical manual':'HR effective'):s?'device punch':h?'historical manual':'none',needsReview:false};
}
export async function readOwnAttendanceMonth(db:Firestore,uid:string,data:unknown,now:()=>number=Date.now){
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).sort().join(',')!=='month,offset')throw new HttpsError('invalid-argument','Choose month and page.');
 const {month,offset}=data as {month:unknown;offset:unknown};
 if(typeof month!=='string'||!/^\d{4}-\d{2}$/.test(month)||!day(month+'-01')||!Number.isInteger(offset)||Number(offset)<0||Number(offset)>30||Number(offset)%PAGE_SIZE!==0)throw new HttpsError('invalid-argument','Choose a valid month and page.');
 const today=new Date(now()+19800000).toISOString().slice(0,10);
 if(month>today.slice(0,7))throw new HttpsError('invalid-argument','Future months are not available.');
 return db.runTransaction(async tx=>{
  await requireStaffFeature(uid,'staffAttendance.own_history',tx);
  const hr=db.collection('hrRecords'),profiles=db.collection('staffAttendanceProfiles');
  const profile=await tx.get(profiles.doc(uid)),employeeId=profile.get('employeeId');
  if(profile.get('status')!=='active'||!id(employeeId))throw new HttpsError('failed-precondition','Your login is not linked to an active employee record.');
  const [employee,links,employeeLinks]=await Promise.all([
   tx.get(hr.doc(employeeId)),tx.get(profiles.where('employeeId','==',employeeId).limit(2)),tx.get(hr.where('recordType','==','employee').where('linkedAuthUid','==',uid).limit(2))
  ]);
  const joined=employee.get('joiningDate');
  if(employee.get('recordType')!=='employee'||employee.get('status')!=='active'||employee.get('linkedAuthUid')!==uid||!day(joined)||links.size!==1||links.docs[0].id!==uid||employeeLinks.size!==1||employeeLinks.docs[0].id!==employeeId)throw new HttpsError('failed-precondition','Employee identity requires HR review before history can be shown.');
  const [year,m]=month.split('-').map(Number);
  const end=new Date(Date.UTC(year,m,0)).getUTCDate(),dates=Array.from({length:end},(_,i)=>month+'-'+String(end-i).padStart(2,'0')).filter(d=>d>=joined&&d<=today);
  const page=dates.slice(Number(offset),Number(offset)+PAGE_SIZE);
  const rows=await Promise.all(page.map(async date=>{
   const [a,s,l,h]=await Promise.all([
    tx.get(hr.where('recordType','==','attendance').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
    tx.get(db.collection('staffShiftSessions').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
    tx.get(db.collection('staffLunchSessions').where('employeeId','==',employeeId).where('date','==',date).limit(2)),
    tx.get(hr.where('recordType','==','historicalAttendanceLunch').where('employeeId','==',employeeId).where('date','==',date).limit(2))
   ]);
   return effectiveOwnDay(date,employeeId,uid,a.docs,s.docs,l.docs,h.docs);
  }));
  return {month,offset,rows,nextOffset:Number(offset)+PAGE_SIZE<dates.length?Number(offset)+PAGE_SIZE:null};
 });
}
export const readOwnAttendanceHistory=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in with your staff account.');
 return readOwnAttendanceMonth(getFirestore(),uid,request.data);
});
