import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp} from 'firebase/firestore';
let env;const actors=[['manager','manager'],['owner','owner'],['caller','telecaller'],['other','telecaller'],['marketing','marketing'],['cashier','cashier']];
before(async()=>{env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});await env.clearFirestore();await env.withSecurityRulesDisabled(async ctx=>{
 const db=ctx.firestore();for(const [uid,role] of actors)await setDoc(doc(db,'users',uid),{role,status:'active'});
 await setDoc(doc(db,'leads','lead'),{assignedToUid:'caller'});
 for(const c of ['internalNotes','communications','activities','dataCorrectionHistory','assignmentHistory'])await setDoc(doc(db,'leads','lead',c,'existing'),{createdBy:'caller',changedBy:'manager'});
 await setDoc(doc(db,'sales','dispatch'),{channel:'online',sourceLeadAssignedToUid:'caller'});
 await setDoc(doc(db,'dispatchOrders','dispatch'),{saleId:'dispatch'});
 await setDoc(doc(db,'dispatchOrders','dispatch','communicationLog','existing'),{actorUid:'caller'});
});});
after(async()=>env?.cleanup());
describe('CRM append and dispatch communication writes retired, unrelated reads preserved',()=>{
 for(const [uid,role] of actors)it(uid+' cannot directly mutate migrated appends',async()=>{
  const db=env.authenticatedContext(uid).firestore();
  for(const c of ['internalNotes','communications','activities','dataCorrectionHistory']){
   const read=c==='dataCorrectionHistory'?['manager','owner','marketing'].includes(role):['manager','owner','marketing','cashier'].includes(role)||uid==='caller';
   await (read?assertSucceeds:assertFails)(getDoc(doc(db,'leads','lead',c,'existing')));
   await assertFails(setDoc(doc(db,'leads','lead',c,'new'),{createdBy:uid,createdByName:'Synthetic',text:'Synthetic note',channel:'whatsapp',eventType:'prepared',message:'Synthetic message',createdAt:serverTimestamp()}));
   await assertFails(updateDoc(doc(db,'leads','lead',c,'existing'),{text:'changed'}));
   await assertFails(deleteDoc(doc(db,'leads','lead',c,'existing')));
  }
  const comm=doc(db,'dispatchOrders','dispatch','communicationLog','existing');
  await (['manager','owner'].includes(role)||uid==='caller'?assertSucceeds:assertFails)(getDoc(comm));
  await assertFails(setDoc(doc(db,'dispatchOrders','dispatch','communicationLog','new'),{eventType:'communication',channel:'whatsapp',action:'prepared',actorUid:uid,invoiceNo:'SYN',message:'Synthetic'}));
  await assertFails(updateDoc(comm,{actorUid:uid}));await assertFails(deleteDoc(comm));
 });
});
