import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const allowed=(v:any)=>v?.status==='active'&&['super_admin','owner','manager'].includes(v.role);
const plain=(v:any)=>v&&typeof v==='object'&&!Array.isArray(v);
const version=(v:any)=>v&&Number.isSafeInteger(v.seconds)&&Number.isSafeInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1e9?{seconds:v.seconds,nanoseconds:v.nanoseconds}:null;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const validDate=(x:any)=>{if(typeof x!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+'T00:00:00Z');return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;};
const today=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return p.year+'-'+p.month+'-'+p.day;};
// Metadata-only staged operation. Does not start a stock session, alter POS settings, restore closed history, or create an exhibition.
export const activateExhibitionEvent=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async req=>{
 const uid=req.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.doc('users/'+uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Exhibition management access required.');
 const d=req.data,e=d?.expected;
 if(!plain(d)||Object.keys(d).sort().join(',')!=='eventId,expected,requestId'||typeof d.eventId!=='string'||d.eventId.length<1||d.eventId.length>200||d.eventId.includes('/')||d.eventId==='__legacy_pos_exhibition__'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!plain(e)||Object.keys(e).sort().join(',')!=='endDate,eventName,startDate,status,version'||e.status!=='closed'||typeof e.eventName!=='string'||!e.eventName.trim()||e.eventName.length>200||!validDate(e.startDate)||!validDate(e.endDate)||e.endDate<e.startDate||(e.version!==null&&!version(e.version)))throw new HttpsError('invalid-argument','Select a reviewed configured exhibition.');
 const expected={eventName:e.eventName,startDate:e.startDate,endDate:e.endDate,status:e.status,version:version(e.version)},digest=hash({id:d.eventId,expected}),ref=db.doc('exhibitionEvents/'+d.eventId),receipt=db.doc('exhibitionActivationRequests/'+hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [user,snap,prior]=await Promise.all([tx.get(actor),tx.get(ref),tx.get(receipt)]);
  if(!allowed(user.data()))throw new HttpsError('permission-denied','Exhibition management access required.');
  if(prior.exists){if(prior.data()?.uid!==uid||prior.data()?.digest!==digest)throw new HttpsError('already-exists','Request ID already used.');return {activated:true,replayed:true};}
  if(!snap.exists)throw new HttpsError('not-found','Exhibition not found.');
  const old=snap.data()!;
  const actual={eventName:old.eventName,startDate:old.startDate,endDate:old.endDate,status:old.status,version:version(old.updatedAt)};
  if(JSON.stringify(actual)!==JSON.stringify(expected)||old.updatedAt!=null&&!version(old.updatedAt))throw new HttpsError('failed-precondition','Exhibition changed. Refresh and review.');
  if(old.stockReconciliation!=null||old.closedAt!=null||old.closedBy!=null)throw new HttpsError('failed-precondition','A formally closed or reconciled exhibition cannot be reactivated.');
  if(old.endDate<today())throw new HttpsError('failed-precondition','Past exhibitions cannot be reactivated.');
  if(typeof old.venue!=='string'||!old.venue.trim()||typeof old.city!=='string'||!old.city.trim())throw new HttpsError('failed-precondition','Exhibition details are incomplete.');
  const stamp=FieldValue.serverTimestamp();
  tx.update(ref,{status:'active',updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,eventId:d.eventId,createdAt:stamp});
  return {activated:true,replayed:false};
 });
});
