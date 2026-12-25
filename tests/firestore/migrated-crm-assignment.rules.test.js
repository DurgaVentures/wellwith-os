import {after,before,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,updateDoc,getDoc,serverTimestamp} from 'firebase/firestore';
let env;
const initial={enabled:false,defaultAssigneeUid:'',defaultAssigneeName:''};
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of ['super_admin','owner','manager','telecaller','marketing'])await setDoc(doc(db,'users',role),{role,status:'active'});
  await setDoc(doc(db,'businessSettings','crmAssignment'),initial);
 });
});
after(async()=>env?.cleanup());
it('denies direct CRM assignment updates for every formerly authorized caller; preserves staff reads',async()=>{
 for(const uid of ['super_admin','owner','manager','telecaller','marketing']){
  const db=env.authenticatedContext(uid).firestore(),ref=doc(db,'businessSettings','crmAssignment');
  await assertSucceeds(getDoc(ref));
  await assertFails(setDoc(ref,{enabled:true,defaultAssigneeUid:'telecaller',defaultAssigneeName:'Synthetic staff',updatedAt:serverTimestamp(),updatedBy:uid}));
  await assertFails(updateDoc(ref,{enabled:false,updatedAt:serverTimestamp(),updatedBy:uid}));
 }
 await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'businessSettings','crmAssignment')));
});
it('denies direct creation after server-side absence, preserves unrelated owner/root settings',async()=>{
 await env.withSecurityRulesDisabled(async ctx=>{await env.clearFirestore();const db=ctx.firestore();for(const role of ['super_admin','owner','manager'])await setDoc(doc(db,'users',role),{role,status:'active'});});
 for(const uid of ['super_admin','owner','manager']){
  const db=env.authenticatedContext(uid).firestore();
  await assertFails(setDoc(doc(db,'businessSettings','crmAssignment'),{...initial,updatedAt:serverTimestamp(),updatedBy:uid}));
  const other=doc(db,'businessSettings','unrelated-fixture');
  if(uid==='manager')await assertFails(setDoc(other,{value:uid}));else await assertSucceeds(setDoc(other,{value:uid}));
 }
});
