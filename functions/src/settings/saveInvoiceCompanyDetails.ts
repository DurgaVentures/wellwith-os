import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const version=(exists:boolean,v:any):string=>!exists?'missing':v===undefined||v===null?'legacy':Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1000000000?String(v.seconds)+':'+String(v.nanoseconds):'invalid';
const roles=new Set(['super_admin','owner']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
function value(v:unknown,max:number,required=false){
 if(typeof v!=='string'||v.trim().length>max||(required&&!v.trim()))throw new HttpsError('invalid-argument','Check company invoice details.');
 return v.trim();
}
// Existing GST invoice form only. Exact version and immutable retry receipt prevent stale save.
// Only the six editable GST Invoice fields. Never overwrite invoice sequence, POS settings, printer settings or other config.
export const saveInvoiceCompanyDetails=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='address,expectedVersion,gstin,legalName,phone,requestId,stateCode,stateName')throw new HttpsError('invalid-argument','Only editable company invoice fields are accepted.');
 if(typeof d.expectedVersion!=='string'||!(/^-?\d+:\d{1,9}$/.test(d.expectedVersion)||['missing','legacy'].includes(d.expectedVersion))||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid version or request ID.');
 const legalName=value(d.legalName,200,true),gstin=value(d.gstin,15).toUpperCase(),address=value(d.address,1000,true),phone=value(d.phone,40),stateCode=value(d.stateCode,2,true),stateName=value(d.stateName,100,true);
 if(!/^\d{2}$/.test(stateCode)||(gstin&&(!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)||!gstin.startsWith(stateCode))))throw new HttpsError('invalid-argument','GSTIN and two-digit state code must match.');
 const ref=db.collection('businessSettings').doc('invoice');
 const fields={legalName,gstin,address,phone,stateCode,stateName};
 const receipt=db.collection('invoiceCompanyDetailsRequests').doc(digest(uid+':'+d.requestId.toLowerCase())),fingerprint=digest({fields,expectedVersion:d.expectedVersion});
 return db.runTransaction(async tx=>{
  const [profile,prior,current]=await Promise.all([tx.get(profileRef),tx.get(receipt),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
  if(prior.exists){const v=prior.data()!;if(v.uid!==uid||v.fingerprint!==fingerprint)throw new HttpsError('already-exists','Settings request already used with different details.');return {saved:true,replayed:true};}
  if(version(current.exists,current.data()?.updatedAt)!==d.expectedVersion)throw new HttpsError('failed-precondition','Company settings changed. Refresh before editing.');
  const stamp=FieldValue.serverTimestamp();tx.set(ref,{...fields,updatedAt:stamp,updatedBy:uid},{merge:true});
  tx.create(receipt,{uid,fingerprint,createdAt:stamp});
  return {saved:true,replayed:false};
 });
 });
