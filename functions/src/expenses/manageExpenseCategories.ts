import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import { callableCors } from '../config/cors.js';
const ROLES=new Set(['super_admin','owner','manager','accounts']);
const UNITS=new Set(['store','online','exhibition','administration','general']);
function validProfile(profile:any){return profile?.status==='active'&&ROLES.has(String(profile.role??''));}
function nameOf(value:unknown,label:string){if(typeof value!=='string')throw new HttpsError('invalid-argument','Enter '+label+'.');const name=value.trim().replace(/\s+/g,' ');if(name.length<2||name.length>60)throw new HttpsError('invalid-argument',label+' must be 2–60 characters.');return name;}
// Preserve the original client key derivation exactly during mixed-version rollout.
// Historical references are never rewritten. Also check actual normalized names
// to prevent duplicate labels that used a different legacy key.
function legacyKey(unit:string,name:string){return unit+'__'+name.trim().toLowerCase().normalize('NFKD').replace(/[\\u0300-\\u036f]/g,'').replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');}
function normalized(name:string){return name.trim().replace(/\s+/g,' ').normalize('NFKC').toLowerCase();}
export const manageExpenseCategories=onCall(
 {cors:callableCors,region:'asia-south1',serviceAccount:'wellwith-functions-runtime@wellwithosnew.iam.gserviceaccount.com'},
 async request=>{
  const uid=request.auth?.uid;if(!uid)throw new HttpsError('unauthenticated','Sign in to WELLWITH OS.');
  const db=getFirestore(),profileRef=db.collection('users').doc(uid),cats=db.collection('expenseCategories');
  if(!validProfile((await profileRef.get()).data()))throw new HttpsError('permission-denied','Expense Master is restricted to Owner, Manager, Accounts and Super Admin.');
  const data=request.data;
  if(data?.action==='addCategory'){
    const unit=data.businessUnit;if(typeof unit!=='string'||!UNITS.has(unit))throw new HttpsError('invalid-argument','Choose a valid business activity.');
    const name=nameOf(data.name,'Category name'),key=legacyKey(unit,name);
    if(key.endsWith('__'))throw new HttpsError('invalid-argument','Enter a valid category name.');
    const ref=cats.doc(key);
    return db.runTransaction(async tx=>{
     const [staff,snap,existing]=await Promise.all([tx.get(profileRef),tx.get(ref),tx.get(cats.where('businessUnit','==',unit))]);
     if(!validProfile(staff.data()))throw new HttpsError('permission-denied','Your role cannot edit Expense Master.');
     if(snap.exists||existing.docs.some(doc=>normalized(String(doc.data().category??''))===normalized(name)))throw new HttpsError('already-exists','This category already exists for this activity.');
     tx.create(ref,{businessUnit:unit,category:name,subcategories:[],createdAt:FieldValue.serverTimestamp(),createdBy:uid,updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
     return {id:ref.id,category:name};
    });
  }
  if(data?.action==='addSubcategory'){
   const categoryId=data.categoryId;
   if(typeof categoryId!=='string'||!categoryId||categoryId.length>150||categoryId.includes('/'))throw new HttpsError('invalid-argument','Select a valid category.');
   const name=nameOf(data.name,'Subcategory name'),ref=cats.doc(categoryId);
   return db.runTransaction(async tx=>{
    const [staff,snap]=await Promise.all([tx.get(profileRef),tx.get(ref)]);
    if(!validProfile(staff.data()))throw new HttpsError('permission-denied','Your role cannot edit Expense Master.');
    if(!snap.exists)throw new HttpsError('not-found','Category no longer exists. Refresh and retry.');
    const current=snap.data()!,old=current.subcategories;
    if(!UNITS.has(String(current.businessUnit))||typeof current.category!=='string'||!Array.isArray(old)||old.some(item=>typeof item!=='string'))throw new HttpsError('failed-precondition','Legacy category requires review; no data was changed.');
    if(old.some(v=>normalized(v)===normalized(name)))throw new HttpsError('already-exists','This subcategory already exists.');
    if(old.length>=100)throw new HttpsError('failed-precondition','Maximum 100 subcategories per category.');
    tx.update(ref,{subcategories:[...old,name],updatedAt:FieldValue.serverTimestamp(),updatedBy:uid});
    return {id:ref.id,subcategory:name};
   });
  }
  throw new HttpsError('invalid-argument','Choose add category or add subcategory.');
 }
);
