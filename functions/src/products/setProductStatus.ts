import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const validId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
// Explicit catalogue visibility status only; does not change prices, SKU, stock or order records.
export const setProductStatus=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='productId,status'||!validId(d.productId)||!['active','inactive'].includes(d.status))throw new HttpsError('invalid-argument','Invalid product status request.');
 const ref=db.collection('products').doc(d.productId);
 return db.runTransaction(async tx=>{
  const [profile,product]=await Promise.all([tx.get(profileRef),tx.get(ref)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(!product.exists)throw new HttpsError('not-found','Product not found.');
  if(product.data()?.status===d.status)return {saved:true,replayed:true};
  tx.update(ref,{status:d.status,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
  return {saved:true,replayed:false};
 });
 });
