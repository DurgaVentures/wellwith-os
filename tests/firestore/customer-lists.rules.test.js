import {after,before,test} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {collection,deleteDoc,doc,getDoc,getDocs,setDoc,updateDoc} from 'firebase/firestore';
let env;
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of ['owner','super_admin','cashier','manager','marketing'])await setDoc(doc(db,'users',role+'_lists'),{role,status:'active'});
  await setDoc(doc(db,'customerListDefinitions','fixture'),{name:'Synthetic List',filter:{kind:'customers',status:'active',channel:'all'},createdBy:'owner_lists',createdAt:1});
 });
});
after(async()=>{await env?.cleanup();});
test('saved list definitions remain callable-only, including Owner and Super Admin',async()=>{
 for(const role of ['owner','super_admin','cashier','manager','marketing']){
  const db=env.authenticatedContext(role+'_lists',{role}).firestore(),ref=doc(db,'customerListDefinitions','fixture');
  await assertFails(getDoc(ref));await assertFails(getDocs(collection(db,'customerListDefinitions')));
  await assertFails(setDoc(doc(db,'customerListDefinitions','new-'+role),{name:'Forged',filter:{kind:'customers',status:'all',channel:'all'}}));
  await assertFails(updateDoc(ref,{name:'Forged'}));await assertFails(deleteDoc(ref));
 }
 const anonymous=env.unauthenticatedContext().firestore();await assertFails(getDoc(doc(anonymous,'customerListDefinitions','fixture')));
});
