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
// No delete operation. The existing deletion policy remains separate.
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
 invalid('Choose create, update or acknowledge.');
 }
);
