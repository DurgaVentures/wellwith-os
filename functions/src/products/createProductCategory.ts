import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&ROLES.has(p.role);
// Creation only. Renaming, deletion and product reassignment remain separate operations.
export const createProductCategory=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).join(',')!=='name'||typeof d.name!=='string'||d.name.trim().length<1||d.name.trim().length>60)throw new HttpsError('invalid-argument','Enter a category name of 1–60 characters.');
 const name=d.name.trim(),normalizedName=name.toLowerCase(),id=normalizedName.replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 if(!id)throw new HttpsError('invalid-argument','Category name needs at least one letter A–Z or digit.');
 const categories=db.collection('productCategories'),ref=categories.doc(id);
 return db.runTransaction(async tx=>{
  const [profile,existing,catalogue,products]=await Promise.all([tx.get(profileRef),tx.get(ref),tx.get(categories),tx.get(db.collection('products'))]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(existing.exists){
   const old=existing.data()!;
   if(String(old.name??'').trim().toLowerCase()===normalizedName)return {id,created:false};
   throw new HttpsError('already-exists','A category with a conflicting name already exists.');
  }
  if(catalogue.docs.some(x=>String(x.data().name??'').trim().toLowerCase()===normalizedName)||products.docs.some(x=>String(x.data().category??'').trim().toLowerCase()===normalizedName))throw new HttpsError('already-exists','This category already exists in the catalogue.');
  tx.create(ref,{name,normalizedName,createdAt:FieldValue.serverTimestamp(),createdBy:uid});
  return {id,created:true};
 });
 });
