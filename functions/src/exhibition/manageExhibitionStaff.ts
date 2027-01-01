import { createHash } from 'node:crypto';
import { FieldValue, getFirestore, Timestamp } from 'firebase-admin/firestore';
import { HttpsError,onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
import { exhibitionManagementRoles, exhibitionPosRoles, overlappingExhibitionWindows, validEventWindow } from './multiExhibitionPolicy.js';

const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=128&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const allowed=(p:any)=>p?.status==='active'&&exhibitionManagementRoles.has(p.role);
const version=(v:unknown)=>v instanceof Timestamp?v.seconds+':'+v.nanoseconds:'';
const ownerOnly=(p:any)=>p?.status==='active'&&['owner','super_admin'].includes(p.role);
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const validVersion=(v:unknown)=>v===null||typeof v==='string'&&/^\d+:\d{1,9}$/.test(v);
export const MULTI_EXHIBITION_GATE='businessSettings/multiExhibitionExecution';
const validReady=(row:any)=>row?.executionVersion===1&&row.state==='ready'&&typeof row.activatedBy==='string'&&row.activatedBy&&row.activatedAt instanceof Timestamp&&row.updatedAt instanceof Timestamp&&row.updatedAt.isEqual(row.activatedAt)&&row.updatedBy===row.activatedBy&&uuid(row.requestId)&&typeof row.activationDigest==='string'&&/^[a-f0-9]{64}$/.test(row.activationDigest);
export function requireMultiExhibitionReady(snapshot:FirebaseFirestore.DocumentSnapshot){
 if(!snapshot.exists||!validReady(snapshot.data()))throw new HttpsError('failed-precondition','Multi-exhibition execution is not enabled. Complete the reviewed release before activating.');
}
function gateStatus(snapshot:FirebaseFirestore.DocumentSnapshot,actor:any){
 const row=snapshot.data(),ready=validReady(row);
 if(snapshot.exists&&!ready&&(row?.executionVersion!==1||row?.state!=='off'||!version(row.updatedAt)))throw new HttpsError('failed-precondition','Execution rollout marker requires management review.');
 return {executionVersion:1,state:ready?'ready':'off',version:snapshot.exists?version(row?.updatedAt??row?.activatedAt):null,canActivate:ownerOnly(actor)&&!ready};
}
async function executionAction(db:FirebaseFirestore.Firestore,uid:string,d:any){
 const actorRef=db.doc('users/'+uid),gate=db.doc(MULTI_EXHIBITION_GATE);
 if(d.action==='executionStatus'){
  if(Object.keys(d).join(',')!=='action')throw new HttpsError('invalid-argument','Read execution status only.');
  return db.runTransaction(async tx=>{const [actor,snapshot]=await Promise.all([tx.get(actorRef),tx.get(gate)]);
   if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');return gateStatus(snapshot,actor.data());});
 }
 if(Object.keys(d).sort().join(',')!=='action,confirmed,executionVersion,expectedVersion,requestId'||d.executionVersion!==1||d.confirmed!==true||!validVersion(d.expectedVersion)||!uuid(d.requestId))throw new HttpsError('invalid-argument','Confirm the exact reviewed execution rollout.');
 const activationDigest=hash(JSON.stringify([uid,d.executionVersion,d.expectedVersion,d.requestId.toLowerCase(),true]));
 return db.runTransaction(async tx=>{const [actor,snapshot]=await Promise.all([tx.get(actorRef),tx.get(gate)]);
  if(!ownerOnly(actor.data()))throw new HttpsError('permission-denied','Only owner or super admin can activate execution.');
  const status=gateStatus(snapshot,actor.data()),row=snapshot.data();
  if(status.state==='ready'){if(row?.activatedBy===uid&&row?.requestId===d.requestId.toLowerCase()&&row?.activationDigest===activationDigest)return {...status,replayed:true};throw new HttpsError('failed-precondition','Execution is already enabled. Refresh management status.');}
  if(status.version!==d.expectedVersion)throw new HttpsError('failed-precondition','Execution rollout changed. Refresh management status.');
  const stamp=Timestamp.now();
  tx.set(gate,{executionVersion:1,state:'ready',activatedBy:uid,activatedAt:stamp,updatedBy:uid,updatedAt:stamp,requestId:d.requestId.toLowerCase(),activationDigest});
  return {executionVersion:1,state:'ready',version:version(stamp),canActivate:false,replayed:false};
 });
}
const assignableStatuses=new Set(['active','draft','planned','upcoming']);

// One canonical staff roster per event; a per-staff transaction lock prevents
// concurrent owners assigning that staff to overlapping venues. Historical sales,
// held bills, customer records and invoice numbering are deliberately untouched.
export const manageExhibitionStaff=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data,db=getFirestore();
 if(d&&typeof d==='object'&&!Array.isArray(d)&&['executionStatus','activateExecution'].includes(d.action))return executionAction(db,uid,d);
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='eventId,executionVersion,expectedVersion,requestId,staffUids'||d.executionVersion!==1||
 !idOk(d.eventId)||typeof d.expectedVersion!=='string'||!/^\d+:\d{1,9}$/.test(d.expectedVersion)||
 typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||
 !Array.isArray(d.staffUids)||d.staffUids.some((id:unknown)=>!idOk(id))||new Set(d.staffUids).size!==d.staffUids.length||d.staffUids.length>100)
  throw new HttpsError('invalid-argument','Choose valid, unique staff members.');
 const staffUids=(d.staffUids as string[]).slice().sort();
 const actorRef=db.doc('users/'+uid),eventRef=db.doc('exhibitionEvents/'+d.eventId);
 const receipt=db.doc('exhibitionStaffRequests/'+hash(uid+':'+d.requestId.toLowerCase()));
 const digest=hash(JSON.stringify({executionVersion:1,eventId:d.eventId,expectedVersion:d.expectedVersion,staffUids}));
 return db.runTransaction(async tx=>{
  const [actor,snap,prior,gate]=await Promise.all([tx.get(actorRef),tx.get(eventRef),tx.get(receipt),tx.get(db.doc(MULTI_EXHIBITION_GATE))]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Management access required.');
  requireMultiExhibitionReady(gate);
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
  tx.update(eventRef,{staffUids,stockScopeVersion:1,executionStartAt:Timestamp.fromMillis(Date.parse(event.startDate+'T00:00:00+05:30')),executionEndAt:Timestamp.fromMillis(Date.parse(event.endDate+'T00:00:00+05:30')+86400000),updatedBy:uid,updatedAt:stamp});
  tx.create(receipt,{uid,eventId:eventRef.id,digest,staffUids,createdAt:stamp});
  return {id:eventRef.id,staffUids,replayed:false};
 });
});
