import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp} from 'firebase/firestore';
let env;
const inventory=['super_admin','owner','manager','inventory_manager'];
const other=['cashier','accounts','telecaller','inactive'];
const transfer={status:'completed',quantity:1,sourceBatchId:'source',destinationBatchId:'destination',fromWarehouse:'store',toWarehouse:'exhibition',sourceMovementId:'out',destinationMovementId:'in'};
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();for(const role of [...inventory,...other])await setDoc(doc(db,'users',role),{role:role==='inactive'?'inventory_manager':role,status:role==='inactive'?'inactive':'active'});
  await setDoc(doc(db,'warehouseTransfers','existing'),{...transfer,createdBy:'inventory_manager'});
 });
});
after(async()=>env?.cleanup());
describe('Warehouse transfer records are written only by the deployed transaction callable',()=>{
 for(const role of [...inventory,...other])it(role+' retains exact transfer read access but cannot directly write',async()=>{
  const db=env.authenticatedContext(role).firestore();
  await (inventory.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'warehouseTransfers','existing')));
  await assertFails(setDoc(doc(db,'warehouseTransfers','new-'+role),{...transfer,createdBy:role,createdAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(db,'warehouseTransfers','existing'),{quantity:2}));
  await assertFails(deleteDoc(doc(db,'warehouseTransfers','existing')));
 });
});
