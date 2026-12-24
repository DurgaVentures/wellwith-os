import {createHash} from 'node:crypto';
import {FieldValue,getFirestore,type DocumentSnapshot,type Transaction,type Firestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const norm=(v:unknown)=>String(v??'').trim().toLowerCase();
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
function version(s:DocumentSnapshot){
 const t=s.updateTime;
 if(!t)throw new HttpsError('failed-precondition','Category version unavailable. Refresh.');
 return hash([s.id,t.seconds,t.nanoseconds]);
}
async function inspect(db:Firestore,tx:Transaction,id:string,expectedName:string){
 const [s,products]=await Promise.all([tx.get(db.collection('productCategories').doc(id)),tx.get(db.collection('products').limit(1001))]);
 if(!s.exists||String(s.data()?.name??'').trim()!==expectedName)throw new HttpsError('failed-precondition','Category changed. Refresh and review.');
 if(products.size>1000)throw new HttpsError('resource-exhausted','Catalogue is too large for safe unused-category validation.');
 // Include inactive and legacy case/spacing variants: no referenced category is ever deleted.
 if(products.docs.some(p=>norm(p.data().category)===norm(expectedName)))throw new HttpsError('failed-precondition','Category is assigned to products. Reassign them before deleting.');
 return {s,version:version(s)};
}
/** Migrates ONLY the existing explicitly confirmed unused-category delete action.
 * No product, invoice, historical sale, stock, role or other data mutation.
 * This callable is not registered until reviewed and tested.
 */
export const deleteUnusedProductCategory=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||!idOk(d.categoryId)||typeof d.expectedName!=='string'||!d.expectedName.trim()||d.expectedName.trim().length>60)throw new HttpsError('invalid-argument','Select a stored product category.');
 const expectedName=d.expectedName.trim(),categoryId=d.categoryId;
 if(d.action==='preview'&&Object.keys(d).sort().join(',')==='action,categoryId,expectedName')return db.runTransaction(async tx=>{
  const profile=await tx.get(actor);if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  const x=await inspect(db,tx,categoryId,expectedName);return {categoryId,name:expectedName,version:x.version,unused:true};
 });
 if(d.action!=='delete'||Object.keys(d).sort().join(',')!=='action,categoryId,confirmed,expectedName,requestId,version'||d.confirmed!==true||typeof d.version!=='string'||!/^[a-f0-9]{64}$/.test(d.version)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Review and explicitly confirm the unused category.');
 const digest=hash({categoryId,expectedName,version:d.version}),receipt=db.collection('categoryDeleteRequests').doc(hash([uid,d.requestId.toLowerCase()]));
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest||p.categoryId!==categoryId)throw new HttpsError('already-exists','Deletion request already used.');return {deleted:true,categoryId,replayed:true};}
  const x=await inspect(db,tx,categoryId,expectedName);
  if(x.version!==d.version)throw new HttpsError('failed-precondition','Category changed after review. Refresh and confirm again.');
  tx.delete(x.s.ref);
  tx.create(receipt,{uid,digest,categoryId,categoryName:expectedName,createdAt:FieldValue.serverTimestamp()});
  return {deleted:true,categoryId,replayed:false};
 });
});
