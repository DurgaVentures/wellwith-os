import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc} from 'firebase/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
test('unchanged production rules deny client reads and writes to Sales Desk receipts and pending reorder queue',async()=>{
 const e=await initializeTestEnvironment({projectId:'demo-wa-salesdesk',firestore:{host:'127.0.0.1',port:18511,rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});
 try {
  const roles=['super_admin','owner','manager','telecaller','marketing','cashier','dispatch','hr','inventory_manager','accounts'];
  await e.withSecurityRulesDisabled(async c=>{
   const db=c.firestore();
   await Promise.all(roles.map(role=>setDoc(doc(db,'users',role),{status:'active',role})));
   await setDoc(doc(db,'whatsappSalesDeskProfileReceipts','fixture'),{createdBy:'telecaller',fingerprint:'fixture'});
   await setDoc(doc(db,'customerReorderOrders','wa_fixture'),{source:'whatsapp_staff',status:'pending_review',createdBy:'telecaller'});
  });
  for(const c of [...roles.map(role=>e.authenticatedContext(role,{role})),e.authenticatedContext('customer',{role:'customer',customerId:'fixture'}),e.unauthenticatedContext()]){
   const db=c.firestore();
   for(const [path,id] of [['whatsappSalesDeskProfileReceipts','fixture'],['customerReorderOrders','wa_fixture']]){
    const ref=doc(db,path,id);
    await assertFails(getDoc(ref));await assertFails(getDocs(collection(db,path)));await assertFails(setDoc(doc(db,path,'new-fixture'),{status:'pending_review'}));await assertFails(updateDoc(ref,{status:'completed'}));await assertFails(deleteDoc(ref));
   }
  }
 } finally {await e.cleanup();}
});
