import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const MANAGERS=new Set(['super_admin','owner','hr']);
const STAFF=new Set(['accounts','cashier','dispatch','hr','inventory_manager','manager','marketing','owner','super_admin','telecaller']);
const CATEGORIES=new Set(['General','Important','Policy Update','Event','Urgent']);
function has(profile:any,roles:Set<string>){return profile?.status==='active'&&roles.has(String(profile.role??''));}
function invalid(message:string):never{throw new HttpsError('invalid-argument',message);}
function validId(value:unknown):value is string{return typeof value==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value);}
function day():string{return new Date(Date.now()+330*60000).toISOString().slice(0,10);}
function validate(data:any){
 const title=typeof data?.title==='string'?data.title.trim():'',body=typeof data?.body==='string'?data.body.trim():'';
 if(!title||title.length>120)invalid('Enter a title between 1 and 120 characters.');
 if(!body||body.length>3000)invalid('Enter notice text between 1 and 3,000 characters.');
 if(!CATEGORIES.has(data?.category)||!['normal','high'].includes(data?.priority))invalid('Choose a valid category and priority.');
 const expiryDate=data?.expiryDate;
 if(typeof expiryDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(expiryDate)||Number.isNaN(Date.parse(expiryDate))||new Date(expiryDate).toISOString().slice(0,10)!==expiryDate||expiryDate<day())invalid('Choose an expiry date today or later.');
 return {title,body,category:data.category,priority:data.priority,status:'published',expiryDate};
}
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
// Archive activation stays off until direct browser deletion is independently
// retired and verified in production. Only the exact loopback demo fixture
// can exercise the prepared archive operation with this flag off.
const ANNOUNCEMENT_ARCHIVE_ENABLED=false;
function archiveEnabled(){
 return ANNOUNCEMENT_ARCHIVE_ENABLED || (
  process.env.ANNOUNCEMENT_ARCHIVE_EMULATOR_TEST==='true' &&
  process.env.GCLOUD_PROJECT==='demo-pos-ci' &&
  process.env.FIRESTORE_EMULATOR_HOST==='127.0.0.1:8787'
 );
}
const validRequest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const archiveKeys='action,expectedUpdatedAt,noticeId,reason,requestId';
function validVersion(value:unknown):value is number|null{return value===null||(typeof value==='number'&&Number.isFinite(value)&&value>=0);}
// No hard delete, restore, or generic write operation.
export const manageAnnouncements=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in with your WELLWITH OS account.');
 const db=getFirestore(),profile=db.collection('users').doc(uid),notices=db.collection('announcements');
 const data=request.data,action=data?.action,roles=action==='acknowledge'?STAFF:MANAGERS;
 if(!has((await profile.get()).data(),roles))throw new HttpsError('permission-denied','You are not authorised for this announcement action.');
 if(action==='create'){
   const reqId=data.requestId;
   if(typeof reqId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(reqId))invalid('Invalid publish request.');
   const notice=validate(data.notice),fingerprint=hash(JSON.stringify(notice)),ref=notices.doc(hash(uid+':'+reqId.toLowerCase()));
   return db.runTransaction(async tx=>{
     const [staff,snap]=await Promise.all([tx.get(profile),tx.get(ref)]);
     if(!has(staff.data(),MANAGERS))throw new HttpsError('permission-denied','You are not authorised to publish announcements.');
     if(snap.exists){const current=snap.data()!;if(current.createdBy!==uid||current.createFingerprint!==fingerprint)throw new HttpsError('already-exists','Publish request already used; reload announcements.');return {id:ref.id,replayed:true};}
     tx.create(ref,{recordType:'announcement',...notice,readBy:[],createdBy:uid,createdAt:FieldValue.serverTimestamp(),updatedBy:uid,updatedAt:FieldValue.serverTimestamp(),createFingerprint:fingerprint});
     return {id:ref.id,replayed:false};
   });
 }
 if(action==='archive'){
   if(!archiveEnabled())throw new HttpsError('failed-precondition','Announcement archiving is not enabled. No notice was changed.');
   if(!data||Object.keys(data).sort().join(',')!==archiveKeys||!validId(data.noticeId)||!validRequest(data.requestId)||!validVersion(data.expectedUpdatedAt)||typeof data.reason!=='string'||data.reason.trim().length>500)invalid('Review a valid announcement, revision, request and archive reason.');
   const noticeId=data.noticeId,expectedUpdatedAt=data.expectedUpdatedAt,reason=data.reason.trim();
   const requestKey=hash(uid+':'+data.requestId.toLowerCase()),fingerprint=hash(JSON.stringify({action:'archive',noticeId,expectedUpdatedAt,reason}));
   const ref=notices.doc(noticeId),receipt=db.collection('announcementArchiveReceipts').doc(requestKey);
   return db.runTransaction(async tx=>{
     const [staff,snap,prior]=await Promise.all([tx.get(profile),tx.get(ref),tx.get(receipt)]);
     if(!has(staff.data(),MANAGERS))throw new HttpsError('permission-denied','You are not authorised to archive announcements.');
     if(prior.exists){
       const saved=prior.data()!,current=snap.data();
       if(saved.actorUid!==uid||saved.noticeId!==noticeId||saved.fingerprint!==fingerprint)throw new HttpsError('already-exists','Archive request already used for different details.');
       if(!snap.exists||current?.status!=='archived'||current?.archiveReceiptId!==receipt.id)throw new HttpsError('failed-precondition','Archive history cannot be verified. Contact an administrator.');
       return {id:ref.id,archived:true,replayed:true};
     }
     if(!snap.exists)throw new HttpsError('not-found','Announcement not found.');
     const current=snap.data()!;
     if(current.recordType!=='announcement'||current.status!=='published')throw new HttpsError('failed-precondition','Only a published announcement can be archived.');
     const currentVersion=current.updatedAt?.toMillis?.()??null;
     if(!validVersion(currentVersion)||(currentVersion===null&&current.updatedAt!=null)||currentVersion!==expectedUpdatedAt)throw new HttpsError('failed-precondition','Announcement changed or its revision cannot be verified. Reload before archiving.');
     // Keep original content, authorship, publication revision, expiry and
     // readBy exactly as stored. Concurrent acknowledgement is serialized by
     // the transaction; later acknowledgement is rejected by published status.
     const archivedAt=FieldValue.serverTimestamp();
     tx.update(ref,{status:'archived',archivedAt,archivedBy:uid,archiveReason:reason,archiveReceiptId:receipt.id});
     tx.create(receipt,{recordType:'announcementArchiveReceipt',noticeId,actorUid:uid,expectedUpdatedAt,fingerprint,reason,archivedAt});
     return {id:ref.id,archived:true,replayed:false};
   });
 }
 if(action==='update'||action==='acknowledge'){
   if(!validId(data.noticeId))invalid('Select a valid announcement.');
   const ref=notices.doc(data.noticeId),notice=action==='update'?validate(data.notice):null;
   return db.runTransaction(async tx=>{
     const [staff,snap]=await Promise.all([tx.get(profile),tx.get(ref)]);
     if(!has(staff.data(),roles))throw new HttpsError('permission-denied','You are not authorised for this action.');
     if(!snap.exists)throw new HttpsError('not-found','Announcement not found.');
     const current=snap.data()!;
     if(current.recordType!=='announcement'||current.status!=='published')throw new HttpsError('failed-precondition','This is not a published announcement.');
     if(action==='update'){
       if((current.updatedAt?.toMillis?.()??null)!==data.expectedUpdatedAt)throw new HttpsError('failed-precondition','Announcement changed. Reload before saving.');
       tx.update(ref,{...notice,updatedBy:uid,updatedAt:FieldValue.serverTimestamp()});
       return {id:ref.id,updated:true};
     }
     if(typeof current.expiryDate!=='string'||current.expiryDate<day()||!Array.isArray(current.readBy)||current.readBy.some(v=>typeof v!=='string'))throw new HttpsError('failed-precondition','Announcement is expired or cannot be acknowledged. Refresh notices.');
     if(current.readBy.includes(uid))return {id:ref.id,acknowledged:true,replayed:true};
     tx.update(ref,{readBy:FieldValue.arrayUnion(uid)});
     return {id:ref.id,acknowledged:true,replayed:false};
   });
 }
 invalid('Choose create, update, acknowledge or archive.');
 }
);
