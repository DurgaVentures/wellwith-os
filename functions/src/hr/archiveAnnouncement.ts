import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const allowed=(p:any)=>p?.status==='active'&&['super_admin','owner','hr'].includes(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
function exactVersion(s:any):string{
 const v=s.updateTime;if(!v)throw new HttpsError('failed-precondition','Announcement version is unavailable. Refresh and review.');
 return v.seconds+':'+v.nanoseconds;
}
// Review-only migration: hide an existing announcement without deleting content or acknowledgements.
export const archiveAnnouncement=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!validId(d.noticeId))throw new HttpsError('invalid-argument','Select an announcement.');
 const preview=d.action==='preview',commit=d.action==='archive';
 if((preview&&Object.keys(d).sort().join(',')!=='action,noticeId')||(!preview&&(!commit||Object.keys(d).sort().join(',')!=='action,expectedVersion,noticeId,requestId'||typeof d.expectedVersion!=='string'||!/^\d{1,15}:\d{1,9}$/.test(d.expectedVersion)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))))throw new HttpsError('invalid-argument','Review the current notice before archiving.');
 const db=getFirestore(),profile=db.collection('users').doc(uid),ref=db.collection('announcements').doc(d.noticeId);
 if(!allowed((await profile.get()).data()))throw new HttpsError('permission-denied','Active announcements management access required.');
 const receipt=commit?db.collection('announcementArchiveRequests').doc(hash(uid+':'+d.requestId.toLowerCase())):null;
 const digest=commit?hash(JSON.stringify({noticeId:d.noticeId,expectedVersion:d.expectedVersion})):null;
 return db.runTransaction(async tx=>{
  const [actor,snap,prior]=await Promise.all([tx.get(profile),tx.get(ref),receipt?tx.get(receipt):Promise.resolve(null)]);
  if(!allowed(actor.data()))throw new HttpsError('permission-denied','Active announcements management access required.');
  if(prior?.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Archive request already used with different details.');return {archived:true,replayed:true,noticeId:d.noticeId};}
  const notice=snap.data();
  if(!notice||notice.recordType!=='announcement'||notice.status!=='published'||typeof notice.title!=='string'||!Array.isArray(notice.readBy)||notice.readBy.some((v:any)=>typeof v!=='string'))throw new HttpsError('failed-precondition','This published announcement is no longer available. Refresh and review.');
  const version=exactVersion(snap);
  if(preview)return {noticeId:d.noticeId,title:notice.title,acknowledgements:notice.readBy.length,version};
  if(version!==d.expectedVersion)throw new HttpsError('failed-precondition','The announcement or acknowledgement list changed. Review the latest version before archiving.');
  const stamp=FieldValue.serverTimestamp();
  tx.update(ref,{status:'archived',archivedBy:uid,archivedAt:stamp,updatedBy:uid,updatedAt:stamp});
  tx.create(receipt!,{uid,digest,noticeId:d.noticeId,createdAt:stamp});
  return {archived:true,replayed:false,noticeId:d.noticeId};
 });
 });
