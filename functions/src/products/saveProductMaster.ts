import {createHash} from 'node:crypto';
import {FieldValue,getFirestore} from 'firebase-admin/firestore';
import {HttpsError,onCall} from 'firebase-functions/v2/https';
import {callableCors} from '../config/cors.js';
import {validProductReorderDays} from './productReorderPolicy.js';
const roles=new Set(['super_admin','owner','manager','inventory_manager']);
const allowed=(p:any)=>p?.status==='active'&&roles.has(p.role);
const idOk=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=150&&!v.includes('/')&&v!=='.'&&v!=='..'&&!/^__.*__$/.test(v);
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const versionOk=(v:unknown):v is string=>typeof v==='string'&&/^-?\d+:\d{1,9}$/.test(v);
const timestampVersion=(v:any):string|null=>v===undefined||v===null?null:Number.isSafeInteger(v.seconds)&&Number.isInteger(v.nanoseconds)&&v.nanoseconds>=0&&v.nanoseconds<1000000000?String(v.seconds)+':'+String(v.nanoseconds):'invalid';
const tagIds=new Set(['blood-sugar','heart-health','digestion','joint-comfort','skin-hair','general-nutrition']);
const stringFields={sku:100,name:250,category:60,subcategory:100,hsnCode:20,barcode:100,description:15000,imageUrl:2000,unit:50} as const;
const numberFields=['gstRate','retailPrice','b2bPrice','onlinePrice','minimumOnlinePrice','piecesPerPack','piecePrice','purchaseCost','reorderLevel'] as const;
const boolFields=['isFeatured','batchTracking','expiryTracking'] as const;
const keys=[...Object.keys(stringFields),...numberFields,...boolFields,'healthConcernTags'];
const expectedKeys=keys.slice().sort().join(',');
const keysWithMrp=[...keys,'mrp'].sort().join(',');
const keysWithReorder=[...keys,'reorderDays'].sort().join(',');
const keysWithMrpAndReorder=[...keys,'mrp','reorderDays'].sort().join(',');
function payload(v:any){
 if(!v||typeof v!=='object'||Array.isArray(v)||![expectedKeys,keysWithMrp,keysWithReorder,keysWithMrpAndReorder].includes(Object.keys(v).sort().join(',')))throw new HttpsError('invalid-argument','Invalid product field shape.');
 const result:any={};
 for(const [name,max] of Object.entries(stringFields)){const raw=v[name];if(typeof raw!=='string'||raw.trim().length>max)throw new HttpsError('invalid-argument','Check product text fields.');result[name]=raw.trim();}
 if(!result.sku||!result.name||!result.category)throw new HttpsError('invalid-argument','SKU, product name and category required.');
 result.unit=result.unit||'pcs';
 for(const name of numberFields){if(typeof v[name]!=='number'||!Number.isFinite(v[name])||v[name]<0||v[name]>Number.MAX_SAFE_INTEGER/100)throw new HttpsError('invalid-argument','Check non-negative product prices and quantities.');result[name]=v[name];}
 if(result.gstRate>100||!Number.isSafeInteger(result.piecesPerPack)||(result.piecesPerPack>0&&result.piecePrice<=0)||(result.piecesPerPack===0&&result.piecePrice>0))throw new HttpsError('invalid-argument','Check GST rate and piece-pack configuration.');
 for(const name of boolFields){if(typeof v[name]!=='boolean')throw new HttpsError('invalid-argument','Invalid product boolean fields.');result[name]=v[name];}
 if(!Array.isArray(v.healthConcernTags)||v.healthConcernTags.length>6||v.healthConcernTags.some((x:any)=>typeof x!=='string'||!tagIds.has(x)))throw new HttpsError('invalid-argument','Invalid product health tags.');
 result.healthConcernTags=[...new Set(v.healthConcernTags)];
 // Omission preserves both old-client edit semantics and their historical receipt fingerprint.
 if(Object.hasOwn(v,'mrp')){
  if(v.mrp!==null&&(typeof v.mrp!=='number'||!Number.isFinite(v.mrp)||v.mrp<=0||!Number.isSafeInteger(Math.round(v.mrp*100))||Math.round(v.mrp*100)/100!==v.mrp))throw new HttpsError('invalid-argument','MRP must be a positive amount in rupees with up to two decimal places, or blank.');
  result.mrp=v.mrp;
 }
 if(Object.hasOwn(v,'reorderDays')){if(!validProductReorderDays(v.reorderDays))throw new HttpsError('invalid-argument','Reorder days must be a whole number from 1 to 365, or blank.');result.reorderDays=v.reorderDays;}
 return result;
}
// Routine existing product-master workflow; no automatic pricing or stock changes.
// Existing product status is preserved on edit rather than silently reactivating it.
export const saveProductMaster=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
 const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
 const db=getFirestore(),profileRef=db.collection('users').doc(uid);
 if(!allowed((await profileRef.get()).data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
 const d=request.data;
 if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).sort().join(',')!=='expectedVersion,product,productId,requestId'||(d.productId!==null&&!idOk(d.productId))||(d.expectedVersion!==null&&!versionOk(d.expectedVersion))||(!d.productId&&d.expectedVersion!==null)||typeof d.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(d.requestId))throw new HttpsError('invalid-argument','Invalid product save request.');
 const value=payload(d.product),receiptId=hash(uid+':'+d.requestId.toLowerCase()),id=d.productId??receiptId,fingerprint=hash(JSON.stringify({id,expectedVersion:d.expectedVersion,value}));
 const products=db.collection('products'),productRef=products.doc(id),receiptRef=db.collection('productSaveRequests').doc(receiptId),categories=db.collection('productCategories');
 const categoryId=value.category.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
 if(!categoryId)throw new HttpsError('invalid-argument','Category needs at least one letter or digit.');
 const categoryRef=categories.doc(categoryId);
 return db.runTransaction(async tx=>{
  const [profile,prior,snap]=await Promise.all([tx.get(profileRef),tx.get(receiptRef),tx.get(productRef)]);
  if(!allowed(profile.data()))throw new HttpsError('permission-denied','Inventory leadership access required.');
  if(prior.exists){const p=prior.data()!;if(p.createdBy!==uid||p.productId!==id||p.fingerprint!==fingerprint)throw new HttpsError('already-exists','Product request already used with different details.');return {saved:true,id,replayed:true};}
  const current=snap.data();
  if(d.productId){
   const version=timestampVersion(current?.updatedAt);
   if(!current||version==='invalid'||version!==d.expectedVersion)throw new HttpsError('failed-precondition','Product changed since opening. Refresh before updating.');
  }else if(snap.exists)throw new HttpsError('already-exists','Product identifier already exists.');
  const [catalogue,cat,allCategories]=await Promise.all([tx.get(products.limit(1001)),tx.get(categoryRef),tx.get(categories.limit(1001))]);
  if(catalogue.size>1000||allCategories.size>1000)throw new HttpsError('resource-exhausted','Catalogue exceeds the supported duplicate review size. No catalogue change was saved.');
  if(catalogue.docs.some(p=>p.id!==id&&String(p.data().sku??'').trim().toLowerCase()===value.sku.toLowerCase()))throw new HttpsError('already-exists','This SKU already exists. Use a unique SKU.');
  const normalized=value.category.toLowerCase();
  if(cat.exists&&String(cat.data()?.name??'').trim().toLowerCase()!==normalized)throw new HttpsError('already-exists','Category name conflicts with an existing category.');
  const stamp=FieldValue.serverTimestamp();
  if(!cat.exists&&!allCategories.docs.some(x=>String(x.data().name??'').trim().toLowerCase()===normalized))tx.create(categoryRef,{name:value.category,normalizedName:normalized,createdAt:stamp,createdBy:uid,updatedAt:stamp,updatedBy:uid});
  const reorderChange=Object.hasOwn(value,'reorderDays')&&(!current||!Object.hasOwn(current,'reorderDays')||current.reorderDays!==value.reorderDays)?{reorderDaysUpdatedAt:stamp}:{};
  if(d.productId)tx.update(productRef,{...value,...reorderChange,updatedAt:stamp,updatedBy:uid});
  else tx.create(productRef,{...value,...reorderChange,status:'active',updatedAt:stamp,updatedBy:uid,createdAt:stamp,createdBy:uid});
  tx.create(receiptRef,{productId:id,fingerprint,createdBy:uid,createdAt:stamp});
  return {saved:true,id,replayed:false};
 });
 });
