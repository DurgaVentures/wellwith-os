import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
function value(v:unknown,max:number,required=false){
 if(typeof v!=='string'||v.trim().length>max||(required&&!v.trim()))throw new HttpsError('invalid-argument','Check company invoice details.');
 return v.trim();
}
// Fiscal/business identity configuration draft; do not release without explicit approval.
// Only the six editable GST Invoice fields. Never overwrite invoice sequence, POS settings, printer settings or other config.
export const saveInvoiceCompanyDetails=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='address,gstin,legalName,phone,stateCode,stateName')throw new HttpsError('invalid-argument','Only editable company invoice fields are accepted.');
 const legalName=value(d.legalName,200,true),gstin=value(d.gstin,15).toUpperCase(),address=value(d.address,1000,true),phone=value(d.phone,40),stateCode=value(d.stateCode,2,true),stateName=value(d.stateName,100,true);
 if(!/^\d{2}$/.test(stateCode)||(gstin&&(!/^[0-9]{2}[A-Z0-9]{13}$/.test(gstin)||!gstin.startsWith(stateCode))))throw new HttpsError('invalid-argument','GSTIN and two-digit state code must match.');
 const ref=db.collection('businessSettings').doc('invoice');
 await db.runTransaction(async tx=>{
  const profile=await tx.get(profileRef);if(!allowed(profile.data()))throw new HttpsError('permission-denied','Owner or Super Admin required.');
  tx.set(ref,{legalName,gstin,address,phone,stateCode,stateName,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid},{merge:true});
 });
 return {saved:true};
 });
