import { createHash } from 'node:crypto';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const versionOf=(v:unknown)=>v instanceof Timestamp?String(v.seconds)+':'+String(v.nanoseconds):'';
// Legacy events with no update timestamp may use their original immutable
// creation timestamp as a distinct compare-and-set token. No closed event
// or record with an invalid explicit update version is admitted by this path.
const legacyUpcoming=new Set(['draft','planned','upcoming']);
function enableVersion(e:any){const updated=versionOf(e?.updatedAt);if(updated)return updated;
 const created=versionOf(e?.createdAt);return e?.updatedAt===undefined&&legacyUpcoming.has(e?.status)&&created?'created:'+created:'';}
function validDate(v:unknown):v is string {
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
  const parsed=new Date(v+'T00:00:00Z');return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===v;
}
function indiaDate(){
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date());
  const pick=(key:string)=>parts.find(p=>p.type===key)?.value??'';
  return pick('year')+'-'+pick('month')+'-'+pick('day');
}
// Existing "Enable for start date" for a future event with an exact timestamp token only.
// Never opens a completed event, closes stock reconciliation, edits POS,
// changes actual stock or creates sales. Current event closing remains separate.
export const enableUpcomingExhibition=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),profile=db.collection('users').doc(uid);
  if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Management access required.');
  const d=request.data;
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='eventId,expectedStatus,expectedVersion,requestId'||!idOk(d.eventId)||!['closed','draft','planned','upcoming'].includes(d.expectedStatus)||typeof d.expectedVersion!=='string'||!/^(?:created:)?\d+:\d{1,9}$/.test(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid exhibition enable request.');
  const ref=db.collection('exhibitionEvents').doc(d.eventId),receipt=db.collection('exhibitionEnableRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
  const digest=hash(JSON.stringify({eventId:d.eventId,expectedStatus:d.expectedStatus,expectedVersion:d.expectedVersion}));
  return db.runTransaction(async tx=>{
    const [actor,event,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);
    if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');
    if(prior.exists){
      const r=prior.data()!;
      if(r.uid!==uid||r.digest!==digest)throw new HttpsError('already-exists','This request was already used with different details.');
      return {id:ref.id,replayed:true};
    }
    const e=event.data(),today=indiaDate();
    if(!e||e.isPosConfig===true||e.status!==d.expectedStatus||enableVersion(e)!==d.expectedVersion||!validDate(e.startDate)||!validDate(e.endDate)||e.startDate<=today||e.endDate<e.startDate||e.stockReconciliation!==undefined||e.closedAt!==undefined||e.closedBy!==undefined)throw new HttpsError('failed-precondition','Only an unchanged upcoming exhibition without closing records can be enabled here. Refresh and review.');
    const daily=e.dailySalesTarget===undefined?0:e.dailySalesTarget;
    if(typeof daily!=='number'||!Number.isFinite(daily)||daily<0||daily>100000000)throw new HttpsError('failed-precondition','Existing exhibition target is invalid.');
    const stamp=FieldValue.serverTimestamp();
    tx.update(ref,{status:'active',updatedAt:stamp,updatedBy:uid});
    tx.create(receipt,{uid,digest,eventId:ref.id,createdAt:stamp});
    return {id:ref.id,replayed:false};
  });
});

// Current-date activation of an unchanged, versioned draft/planned/upcoming
// event. Unversioned and ambiguous historical/closed cases remain separate.
// This never changes dates, warehouse, stock, POS configuration or sales.
export const activateCurrentExhibition=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),profile=db.collection('users').doc(uid);
  if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Management access required.');
  const d=request.data;
  if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='eventId,expectedStatus,expectedVersion,requestId'||!idOk(d.eventId)||!legacyUpcoming.has(d.expectedStatus)||typeof d.expectedVersion!=='string'||!/^\d+:\d{1,9}$/.test(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid current exhibition activation request.');
  const ref=db.collection('exhibitionEvents').doc(d.eventId),receipt=db.collection('exhibitionEnableRequests').doc(hash(uid+':current:'+d.requestId.toLowerCase()));
  const digest=hash(JSON.stringify({eventId:d.eventId,expectedStatus:d.expectedStatus,expectedVersion:d.expectedVersion}));
  return db.runTransaction(async tx=>{
    const [actor,event,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);
    if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');
    if(prior.exists){
      const r=prior.data()!;
      if(r.uid!==uid||r.digest!==digest)throw new HttpsError('already-exists','This request was already used with different details.');
      return {id:ref.id,replayed:true};
    }
    const e=event.data(),today=indiaDate();
    const canonicalText=(value:unknown,max:number)=>typeof value==='string'&&value.trim().length>0&&value.trim().length<=max;
    if(!e||!canonicalText(e.eventName,200)||!canonicalText(e.venue,300)||!canonicalText(e.city,150)||e.isPosConfig===true||e.status!==d.expectedStatus||versionOf(e.updatedAt)!==d.expectedVersion||!validDate(e.startDate)||!validDate(e.endDate)||e.startDate>today||e.endDate<today||e.endDate<e.startDate||e.stockReconciliation!==undefined||e.closedAt!==undefined||e.closedBy!==undefined)throw new HttpsError('failed-precondition','Only an unchanged, versioned current exhibition without closing records can be activated here. Refresh and review.');
    const daily=e.dailySalesTarget===undefined?0:e.dailySalesTarget;
    if(typeof daily!=='number'||!Number.isFinite(daily)||daily<0||daily>100000000)throw new HttpsError('failed-precondition','Existing exhibition target is invalid.');
    const stamp=FieldValue.serverTimestamp();
    tx.update(ref,{status:'active',updatedAt:stamp,updatedBy:uid});
    tx.create(receipt,{uid,digest,eventId:ref.id,createdAt:stamp});
    return {id:ref.id,replayed:false};
  });
});
