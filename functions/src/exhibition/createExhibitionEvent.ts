import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(x:string)=>createHash('sha256').update(x).digest('hex');
const clean=(v:unknown,max:number)=>typeof v==='string'&&v.trim().length<=max?v.trim():null;
function date(v:unknown):v is string{
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))return false;
 const parsed=new Date(v+'T00:00:00Z');return Number.isFinite(parsed.valueOf())&&parsed.toISOString().slice(0,10)===v;
}
function fields(v:any){
 const eventName=clean(v?.eventName,200),venue=clean(v?.venue,300),city=clean(v?.city,150),state=clean(v?.state,150),pincode=clean(v?.pincode,6);
 if(!eventName||!venue||!city||state===null||pincode===null||(pincode&&!/^\d{6}$/.test(pincode))||!date(v?.startDate)||!date(v?.endDate)||v.endDate<v.startDate)throw new HttpsError('invalid-argument','Complete valid exhibition name, venue, city, dates and PIN code.');
 return {eventName,venue,city,state,pincode,startDate:v.startDate,endDate:v.endDate};
}
// Creates metadata only. Import reads canonical POS configuration, never alters POS settings, stock, sales or expenses.
export const createExhibitionEvent=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Management access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!['create','import'].includes(d.action)||Object.keys(d).sort().join(',')!=='action,event,requestId'||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid exhibition request.');
 const supplied=fields(d.event);
 const ref=db.collection('exhibitionEvents').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,existing]=await Promise.all([tx.get(profileRef),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Management access required.');
  if(existing.exists){
   const data=existing.data()!;
   if(data.createdBy!==uid||data.creationAction!==d.action||(supplied&&Object.keys(supplied).some(k=>data[k]!==supplied[k as keyof typeof supplied])))throw new HttpsError('already-exists','Exhibition creation request already used.');
   return {id:ref.id,created:true,replayed:true};
  }
  let event=supplied;
  const settings=await tx.get(db.collection('businessSettings').doc('invoice'));
  const active=settings.data()?.activeExhibition;
  if(d.action==='import'){
   if(active?.enabled!==true)throw new HttpsError('failed-precondition','No current POS exhibition available to import.');
   event=fields({eventName:active.name,venue:active.venue??'',city:active.city??'',state:active.state??'Karnataka',pincode:active.pincode??'',startDate:active.startDate,endDate:active.endDate});
   if(Object.keys(supplied).some(k=>event![k as keyof typeof supplied]!==supplied[k as keyof typeof supplied]))throw new HttpsError('failed-precondition','POS exhibition changed. Refresh before importing.');
  }
  // Both creation paths share one transaction lock for the normalized identity.
  // Keep old random IDs and request retries intact; no historical event is rewritten.
  const normalizedName=event.eventName.trim().toLowerCase();
  const identity=[normalizedName,event.startDate,event.endDate];
  const lockRef=db.collection('exhibitionEventIdentityLocks').doc(hash(JSON.stringify(identity)));
  const lock=await tx.get(lockRef);
  const matches=await tx.get(db.collection('exhibitionEvents').where('startDate','==',event.startDate).limit(101));
  if(matches.size>100)throw new HttpsError('failed-precondition','Too many events share this start date. Review the exhibition list before creating another.');
  const duplicates=matches.docs.filter(x=>String(x.data().eventName??'').trim().toLowerCase()===normalizedName&&x.data().endDate===event.endDate);
  if(duplicates.length>1)throw new HttpsError('failed-precondition','More than one existing exhibition has this identity. Review the existing events first.');
  if(lock.exists){
   const locked=lock.data();
   if(duplicates.length!==1||locked?.eventId!==duplicates[0].id||JSON.stringify(locked?.identity)!==JSON.stringify(identity))
    throw new HttpsError('failed-precondition','Exhibition identity requires management review.');
  }
  if(duplicates.length===1)return {id:duplicates[0].id,created:false,replayed:true};
  if(d.action==='create'&&active?.enabled===true&&String(active.name??'').trim().toLowerCase()===normalizedName&&active.startDate===event.startDate&&active.endDate===event.endDate)
   throw new HttpsError('failed-precondition','This exhibition already exists in legacy POS settings. Import it from Exhibition Management.');
  tx.create(lockRef,{identity,eventId:ref.id,createdAt:FieldValue.serverTimestamp()});
  tx.create(ref,{...event!,status:'active',creationAction:d.action,...(d.action==='import'?{migratedFrom:'businessSettings/invoice.activeExhibition'}:{}),createdAt:FieldValue.serverTimestamp(),createdBy:uid,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
  return {id:ref.id,created:true,replayed:false};
 });
 });
