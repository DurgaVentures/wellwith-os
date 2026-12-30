import {after,before,test} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {collection,deleteDoc,doc,getDoc,getDocs,setDoc,updateDoc} from 'firebase/firestore';
let env;
const paths=['whatsappGreetingHeads/synthetic','whatsappGreetingHeads/synthetic/versions/1','whatsappGreetingReceipts/synthetic'];
before(async()=>{env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});await env.clearFirestore();await env.withSecurityRulesDisabled(async ctx=>{const db=ctx.firestore();for(const role of ['owner','super_admin','cashier','manager','marketing','telecaller'])await setDoc(doc(db,'users',role+'_greeting'),{role,status:'active'});for(const path of paths)await setDoc(doc(db,path),{fixture:true});});});
after(async()=>await env?.cleanup());
test('Greeting draft/head/immutable versions and receipts are private callable-only, even owner',async()=>{
 for(const role of ['owner','super_admin','cashier','manager','marketing','telecaller']){
 const db=env.authenticatedContext(role+'_greeting',{role}).firestore();
 for(const path of paths){const ref=doc(db,path),parent=path.split('/').slice(0,-1).join('/');await assertFails(getDoc(ref));await assertFails(getDocs(collection(db,parent)));await assertFails(updateDoc(ref,{fixture:false}));await assertFails(setDoc(doc(db,parent,'forged-'+role),{fixture:false}));await assertFails(deleteDoc(ref));}}
 const anon=env.unauthenticatedContext().firestore();for(const path of paths)await assertFails(getDoc(doc(anon,path)));
});
