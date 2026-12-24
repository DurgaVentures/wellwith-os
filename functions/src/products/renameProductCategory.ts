import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';

const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const normalize=(v:unknown)=>String(v??'').trim().toLowerCase();
const slug=(s:string)=>normalize(s).replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
// Review-only. Keep stable category document ID; never delete or write prices, taxes or stock.
// Release only after Product Master canonical category lookup cutover and review of legacy slug writers.
export const renameProductCategory=onCall({cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),actor=db.collection('users').doc(uid);
 if(!allowed((await actor.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='categoryId,expectedName,expectedProductIds,name,requestId,stored'||!idOk(d.categoryId)||typeof d.stored!=='boolean'||typeof d.expectedName!=='string'||!d.expectedName.trim()||d.expectedName.trim().length>60||typeof d.name!=='string'||!d.name.trim()||d.name.trim().length>60||!slug(d.name)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId)||!Array.isArray(d.expectedProductIds)||d.expectedProductIds.length>400||!d.expectedProductIds.every(idOk)||new Set(d.expectedProductIds).size!==d.expectedProductIds.length)throw new HttpsError('invalid-argument','Review a category and at most 400 assigned products.');
 const oldName=d.expectedName.trim(),name=d.name.trim(),oldKey=normalize(oldName),newKey=normalize(name),targetSlug=slug(name),expectedProducts=[...d.expectedProductIds].sort(),digest=hash({categoryId:d.categoryId,stored:d.stored,oldName,name,expectedProducts}),receipt=db.collection('categoryRenameRequests').doc(hash(uid+':'+d.requestId.toLowerCase()));
 return db.runTransaction(async tx=>{
  const [profile,prior]=await Promise.all([tx.get(actor),tx.get(receipt)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.uid!==uid||p.digest!==digest)throw new HttpsError('already-exists','Category rename request already used.');return {id:p.id,count:p.count,replayed:true};}
  const [catalogue,products]=await Promise.all([tx.get(db.collection('productCategories').limit(1001)),tx.get(db.collection('products').limit(5001))]);
  if(catalogue.size>1000||products.size>5000)throw new HttpsError('resource-exhausted','Catalogue is too large for the reviewed atomic rename.');
  const current=catalogue.docs.find(x=>x.id===d.categoryId);
  if(d.stored&&(!current||String(current.data().name??'').trim()!==oldName))throw new HttpsError('failed-precondition','Category name changed. Refresh and review.');
  if(!d.stored&&(d.categoryId!==slug(oldName)||current||catalogue.docs.some(x=>normalize(x.data().name)===oldKey)))throw new HttpsError('failed-precondition','Legacy category changed or its ID conflicts. Refresh and review.');
  if(catalogue.docs.some(x=>x.id!==d.categoryId&&(normalize(x.data().name)===oldKey||normalize(x.data().name)===newKey||x.id===targetSlug)))throw new HttpsError('already-exists','Category name or slug conflicts with another stored category.');
  const matches=products.docs.filter(p=>normalize(p.data().category)===oldKey);
  if(matches.length>400||JSON.stringify(matches.map(p=>p.id).sort())!==JSON.stringify(expectedProducts))throw new HttpsError('failed-precondition','Assigned product set changed. Refresh and review.');
  if(!d.stored&&!matches.length)throw new HttpsError('failed-precondition','Legacy category no longer has products.');
  if(newKey!==oldKey&&products.docs.some(p=>normalize(p.data().category)===newKey))throw new HttpsError('already-exists','The proposed name is already used by a legacy product category.');
  const stamp=FieldValue.serverTimestamp(),id=current?.id??targetSlug,ref=db.collection('productCategories').doc(id);
  if(current)tx.update(current.ref,{name,normalizedName:newKey,updatedAt:stamp,updatedBy:uid});
  else tx.create(ref,{name,normalizedName:newKey,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  for(const p of matches)if(p.data().category!==name)tx.update(p.ref,{category:name,updatedAt:stamp,updatedBy:uid});
  tx.create(receipt,{uid,digest,id,count:matches.length,previousName:oldName,newName:name,createdAt:stamp});
  return {id,count:matches.length,replayed:false};
 });
});
