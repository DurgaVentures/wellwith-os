import { createHash } from 'node:crypto';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError,onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { exhibitionManagementRoles, exhibitionPosRoles, overlappingExhibitionWindows, validEventWindow } from './multiExhibitionPolicy.js';

const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const allowed=(p:any)=>p?.status==='active'&&exhibitionManagementRoles.has(p.role);
const version=(v:unknown)=>v instanceof Timestamp?v.seconds+':'+v.nanoseconds:'';
const assignableStatuses=new Set(['active','draft','planned','upcoming']);

// One canonical staff roster per event; a per-staff transaction lock prevents
// concurrent owners assigning that staff to overlapping venues. Historical sales,
// held bills, customer records and invoice numbering are deliberately untouched.
export const manageExhibitionStaff=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='eventId,expectedVersion,requestId,staffUids'||
 !idOk(d.eventId)||typeof d.expectedVersion!=='string'||!/^\d+:\d{1,9}$/.test(d.expectedVersion)||
 typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||
 !Array.isArray(d.staffUids)||d.staffUids.some((id:unknown)=>!idOk(id))||new Set(d.staffUids).size!==d.staffUids.length||d.staffUids.length>100)
  throw new HttpsError('invalid-argument','Choose valid, unique staff members.');
 const staffUids=(d.staffUids as string[]).slice().sort();
 const db=getFirestore(),actorRef=db.doc('users/'+uid),eventRef=db.doc('exhibitionEvents/'+d.eventId);
 const receipt=db.doc('exhibitionStaffRequests/'+hash(uid+':'+d.requestId.toLowerCase()));
 const digest=hash(JSON.stringify({eventId:d.eventId,expectedVersion:d.expectedVersion,staffUids}));
 return db.runTransaction(async tx=>{
  const [actor,snap,prior]=await Promise.all([tx.get(actorRef),tx.get(eventRef),tx.get(receipt)]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');
  if(prior.exists){
   const saved=prior.data();
   if(saved?.digest!==digest||saved.uid!==uid)throw new HttpsError('already-exists','Assignment request already used.');
   return {id:eventRef.id,staffUids,replayed:true};
  }
  const event=snap.data();
  if(!event||!assignableStatuses.has(event.status)||!validEventWindow(event)||event.closedAt!==undefined||event.closedBy!==undefined||
     event.stockReconciliation!==undefined||version(event.updatedAt)!==d.expectedVersion)
   throw new HttpsError('failed-precondition','Exhibition changed or is closed. Refresh before assigning staff.');
  const old=event.staffUids===undefined?[]:event.staffUids;
  if(!Array.isArray(old)||old.some((v:unknown)=>!idOk(v)))throw new HttpsError('failed-precondition','Existing assignment requires review.');
  const affected=[...new Set<string>([...old,...staffUids])].sort();
  const locks=affected.map(id=>db.doc('exhibitionStaffLocks/'+id));
  // A transaction read of the canonical roster query and per-member lock means
  // a simultaneous request cannot commit conflicting date windows. Each lock
  // stores a monotonically updated revision, not a duplicate schedule.
  const [profiles,lockSnapshots,events]=await Promise.all([
   Promise.all(staffUids.map(id=>tx.get(db.doc('users/'+id)))),
   Promise.all(locks.map(ref=>tx.get(ref))),
   tx.get(db.collection('exhibitionEvents').where('staffUids','array-contains-any',staffUids.length?staffUids.slice(0,30):['__none__']))
  ]);
  for(const p of profiles)if(p.data()?.status!=='active'||!exhibitionPosRoles.has(p.data()?.role))
   throw new HttpsError('failed-precondition','One of the selected staff members is inactive or cannot use POS.');
  // Firestore array-contains-any admits at most 30 elements. Fetch each further
  // group, including all roster members, before writing any locks or event.
  const extra=await Promise.all(Array.from({length:Math.max(0,Math.ceil(staffUids.length/30)-1)},(_,i)=>tx.get(db.collection('exhibitionEvents').where('staffUids','array-contains-any',staffUids.slice((i+1)*30,(i+2)*30)))));
  for(const other of [events,...extra].flatMap(q=>q.docs)){
   const v=other.data();
   if(other.id!==eventRef.id&&assignableStatuses.has(v.status)&&v.closedAt===undefined&&v.closedBy===undefined&&v.stockReconciliation===undefined){
    if(!validEventWindow(v)||overlappingExhibitionWindows(event,v))
     throw new HttpsError('failed-precondition','A selected staff member is already assigned to an overlapping exhibition: '+String(v.eventName??other.id)+'.');
   }
  }
  const stamp=FieldValue.serverTimestamp();
  for(let i=0;i<locks.length;i++){
   const rev=lockSnapshots[i].data()?.revision;
   tx.set(locks[i],{revision:Number.isSafeInteger(rev)&&rev>=0?rev+1:1,updatedAt:stamp});
  }
  tx.update(eventRef,{staffUids,updatedBy:uid,updatedAt:stamp});
  tx.create(receipt,{uid,eventId:eventRef.id,digest,staffUids,createdAt:stamp});
  return {id:eventRef.id,staffUids,replayed:false};
 });
});
