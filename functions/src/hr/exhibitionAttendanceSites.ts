import {FieldValue,Timestamp,type DocumentData,type Firestore,type Transaction} from 'firebase-admin/firestore';
import {HttpsError} from 'firebase-functions/v2/https';
import {isExhibitionLive} from '../exhibition/multiExhibitionPolicy.js';
import {matchAttendanceSite,type AttendanceLocation,type AttendanceSite} from './attendanceSites.js';
const versionOf=(value:unknown)=>value instanceof Timestamp?String(value.seconds)+':'+value.nanoseconds:null;
function validDate(value:unknown): value is string{
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const parsed=new Date(value+'T00:00:00Z');return Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===value;
}
function finiteNumber(value:unknown,min:number,max:number):value is number{return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;}
export async function saveEventAttendanceSite(db: Firestore, uid: string, input: Record<string,unknown>) {
  const fields = ['action','requestId','expectedVersion','enabled','siteName','latitude','longitude','radiusMeters','activeFrom','activeThrough','eventId'];
  const { action, requestId, expectedVersion, enabled, siteName, latitude, longitude, radiusMeters, activeFrom, activeThrough, eventId } = input;
  if((typeof eventId!=='string'||!eventId||eventId.length>128||eventId.includes('/')||eventId==='.'||eventId==='..'||/^__.*__$/.test(eventId)))throw new HttpsError('invalid-argument','Select a valid exhibition event.');
  if (Object.keys(input).some(k=>!fields.includes(k)) || action !== 'saveExhibitionAttendanceSite' ||
      typeof requestId !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(requestId) ||
      !(expectedVersion === null || (typeof expectedVersion === 'string' && /^\d{1,12}:\d{1,9}$/.test(expectedVersion))) ||
      typeof enabled !== 'boolean' || typeof siteName !== 'string' || !siteName.trim() || siteName.trim().length > 80 ||
      !finiteNumber(latitude,-90,90) || !finiteNumber(longitude,-180,180) || !finiteNumber(radiusMeters,25,2000) ||
      !validDate(activeFrom) || !validDate(activeThrough) || activeThrough < activeFrom ||
      Date.parse(`${activeThrough}T00:00:00Z`) - Date.parse(`${activeFrom}T00:00:00Z`) > 365*86400000)
    throw new HttpsError('invalid-argument', 'Choose a valid exhibition name, coordinates, radius (25–2,000 m), and an authorized period of at most 366 days.');
  const next = { ...(eventId?{eventId}:{}), enabled, siteName:siteName.trim(), latitude, longitude, radiusMeters, activeFrom, activeThrough };
  const ref = db.doc('exhibitionAttendanceSites/'+eventId);
  const receiptRef = ref.collection('changes').doc(requestId);
  const same = (row: DocumentData | undefined) => Object.entries(next).every(([k,v])=>row?.[k]===v);
  return db.runTransaction(async tx=>{
    const [actor, current, receipt] = await tx.getAll(db.doc(`users/${uid}`),ref,receiptRef);
    const event=await tx.get(db.doc('exhibitionEvents/'+eventId));
    if (actor.get('status')!=='active'||!['hr','owner','super_admin'].includes(actor.get('role')))
      throw new HttpsError('permission-denied','Only active HR, Owner or Super Admin can configure an exhibition attendance area.');
    if (receipt.exists) {
      if (receipt.get('updatedBy')!==uid || receipt.get('expectedVersion')!==expectedVersion || !same(receipt.get('after')))
        throw new HttpsError('already-exists', 'This request ID belongs to another change.');
      return {requestId,replayed:true};
    }
    if((!event?.exists||event.get('stockScopeVersion')!==1||!['active','draft','planned','upcoming'].includes(event.get('status'))||event.get('closedAt')!==undefined||!validDate(event.get('startDate'))||!validDate(event.get('endDate'))||activeFrom<event.get('startDate')||activeThrough>event.get('endDate')))throw new HttpsError('failed-precondition','GPS dates must stay within the selected exhibition event.');
    if (current.exists ? !expectedVersion || versionOf(current.get('updatedAt'))!==expectedVersion : expectedVersion!==null)
      throw new HttpsError('failed-precondition','Exhibition attendance settings changed. Reload before saving.');
    if (!current.exists&&!enabled) throw new HttpsError('failed-precondition','There is no exhibition attendance area to disable.');
    const stamp=FieldValue.serverTimestamp();
    tx.create(receiptRef,{ before:current.data()??null, after:next, expectedVersion, updatedBy:uid, createdAt:stamp });
    tx.set(ref,{...next, updatedBy:uid, updatedAt:stamp});
    return {requestId,replayed:false};
  });
}

// Resolve the server-owned assignment; never trust a client-supplied event ID.
// An assigned active event suppresses the old shared exhibition geofence.
export async function assignedExhibitionAttendanceSite(db:Firestore,uid:string,date:string,legacy:DocumentData|undefined,tx?:Transaction):Promise<DocumentData|undefined>{
 const q=db.collection('exhibitionEvents').where('staffUids','array-contains',uid).limit(101);
 const result=tx?await tx.get(q):await q.get();
 if(result.size>100)throw new HttpsError('failed-precondition','Attendance assignments exceed review limit. Contact HR.');
 const active=result.docs.filter(d=>d.get('stockScopeVersion')===1&&isExhibitionLive({id:d.id,...d.data()} as any,date));
 if(!active.length)return result.docs.some(d=>d.get('stockScopeVersion')===1&&validDate(d.get('startDate'))&&validDate(d.get('endDate'))&&d.get('startDate')<=date&&date<=d.get('endDate'))?undefined:legacy;
 if(active.length!==1)throw new HttpsError('failed-precondition','More than one current exhibition assignment. Contact HR.');
 const id=active[0].id,ref=db.doc('exhibitionAttendanceSites/'+id),site=tx?await tx.get(ref):await ref.get();
 return site.exists&&site.get('eventId')===id?site.data():undefined;
}

export function matchEventAttendanceSite(location:AttendanceLocation,store:DocumentData|undefined,exhibition:DocumentData|undefined,date:string):AttendanceSite&{eventId?:string}{
 const site=matchAttendanceSite(location,store,exhibition,date);
 return site.siteId==='exhibition'&&typeof exhibition?.eventId==='string'?{...site,eventId:exhibition.eventId}:site;
}
