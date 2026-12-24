import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp} from 'firebase/firestore';

let env;
const marketingRoles=['super_admin','owner','manager','marketing','accounts'];
const expenseRoles=['super_admin','owner','manager','accounts'];
const roles=[...new Set([...marketingRoles,...expenseRoles,'cashier','telecaller','inactive'])];
before(async()=>{
 env=await initializeTestEnvironment({projectId:'demo-marketing-expense-callable-only',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of roles)await setDoc(doc(db,'users',role),{role:role==='inactive'?'owner':role,status:role==='inactive'?'inactive':'active'});
  await setDoc(doc(db,'marketingCampaigns','existing'),{name:'Synthetic campaign',status:'draft'});
  await setDoc(doc(db,'expenseCategories','existing'),{businessUnit:'store',category:'Synthetic category',subcategories:['One'],createdBy:'owner',createdAt:new Date(0),updatedBy:'owner',updatedAt:new Date(0)});
 });
});
after(async()=>env?.cleanup());
describe('migrated campaign and expense category writes are server-only',()=>{
 for(const role of roles) {
  it(role+' cannot directly create, update or delete either collection',async()=>{
   const db=env.authenticatedContext(role).firestore();
   await assertFails(setDoc(doc(db,'marketingCampaigns','new_'+role),{name:'Synthetic campaign',status:'draft'}));
   await assertFails(updateDoc(doc(db,'marketingCampaigns','existing'),{status:'active'}));
   await assertFails(deleteDoc(doc(db,'marketingCampaigns','existing')));
   await assertFails(setDoc(doc(db,'expenseCategories','new_'+role),{businessUnit:'store',category:'Synthetic category',subcategories:['One'],createdBy:role,createdAt:serverTimestamp(),updatedBy:role,updatedAt:serverTimestamp()}));
   await assertFails(updateDoc(doc(db,'expenseCategories','existing'),{subcategories:['One','Two'],updatedBy:role,updatedAt:serverTimestamp()}));
   await assertFails(deleteDoc(doc(db,'expenseCategories','existing')));
  });
  it(role+' retains exactly its previous read access',async()=>{
   const db=env.authenticatedContext(role).firestore();
   await (marketingRoles.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'marketingCampaigns','existing')));
   await (expenseRoles.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'expenseCategories','existing')));
  });
 }
 it('anonymous caller cannot read or write',async()=>{
  const db=env.unauthenticatedContext().firestore();
  for(const c of ['marketingCampaigns','expenseCategories']){
   await assertFails(getDoc(doc(db,c,'existing')));
   await assertFails(setDoc(doc(db,c,'anonymous'),{name:'Synthetic'}));
   await assertFails(updateDoc(doc(db,c,'existing'),{updatedBy:'anonymous'}));
   await assertFails(deleteDoc(doc(db,c,'existing')));
  }
 });
});
