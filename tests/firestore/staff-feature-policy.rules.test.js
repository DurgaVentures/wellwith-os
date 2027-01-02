import {after,before,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {collection,doc,getDoc,getDocs,setDoc,updateDoc,deleteDoc} from 'firebase/firestore';
const roles=['super_admin','owner','manager','cashier','inventory_manager','accounts','dispatch','hr','marketing','telecaller'];
let env;
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of roles)await setDoc(doc(db,'users',role),{role,status:'active'});
  await setDoc(doc(db,'users','inactive'),{role:'cashier',status:'inactive'});
  await setDoc(doc(db,'staffFeaturePolicySignals','current'),{revision:1});
  await setDoc(doc(db,'staffFeaturePolicies','role_cashier'),{kind:'role',values:{'sales.general':true}});
 });
});
after(async()=>env?.cleanup());
it('all active standard roles can read only the revision, never raw policy or write marker',async()=>{
 for(const role of roles){
  const db=env.authenticatedContext(role).firestore();
  await assertSucceeds(getDoc(doc(db,'staffFeaturePolicySignals','current')));
  await assertFails(getDocs(collection(db,'staffFeaturePolicySignals')));
  await assertFails(getDoc(doc(db,'staffFeaturePolicySignals','other')));
  await assertFails(updateDoc(doc(db,'staffFeaturePolicySignals','current'),{revision:2}));
  await assertFails(deleteDoc(doc(db,'staffFeaturePolicySignals','current')));
  await assertFails(getDoc(doc(db,'staffFeaturePolicies','role_cashier')));
  await assertFails(setDoc(doc(db,'staffFeaturePolicies','role_cashier'),{values:{'sales.general':false}}));
 }
 for(const db of [env.unauthenticatedContext().firestore(),env.authenticatedContext('inactive').firestore()])await assertFails(getDoc(doc(db,'staffFeaturePolicySignals','current')));
});
