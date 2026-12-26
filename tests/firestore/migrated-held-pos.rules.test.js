import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,getDocs,collection,query,where,updateDoc,deleteDoc} from 'firebase/firestore';
let env;
const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
const record=uid=>({status:'held',createdBy:uid,channel:'store',cart:[{productId:'synthetic',qty:1}]});
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of roles){await setDoc(doc(db,'users',role),{role,status:'active'});await setDoc(doc(db,'posHeldBills',role),record(role));}
  await setDoc(doc(db,'users','inactive'),{role:'cashier',status:'inactive'});
  await setDoc(doc(db,'posHeldBills','private'),record('cashier'));
 });
});
after(async()=>env?.cleanup());
describe('Held POS save is callable-only; legacy resume/discard is preserved',()=>{
 for(const role of roles)it(role+' cannot directly create or update a new held draft but can read and discard',async()=>{
  const db=env.authenticatedContext(role).firestore(),existing=doc(db,'posHeldBills',role);
  await assertFails(setDoc(doc(db,'posHeldBills','new-'+role),record(role)));
  await assertSucceeds(getDoc(existing));
  await assertSucceeds(getDocs(query(collection(db,'posHeldBills'),where('status','==','held'))));
  await assertFails(updateDoc(existing,{cart:[{productId:'changed',qty:2}]}));
  await assertSucceeds(deleteDoc(existing));
 });
 it('inactive and unauthenticated users remain denied',async()=>{
  for(const db of [env.authenticatedContext('inactive').firestore(),env.unauthenticatedContext().firestore()]){
   await assertFails(getDoc(doc(db,'posHeldBills','private')));
   await assertFails(deleteDoc(doc(db,'posHeldBills','private')));
   await assertFails(setDoc(doc(db,'posHeldBills','denied'),record('inactive')));
  }
 });
});
