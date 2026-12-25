import {after,before,beforeEach,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,updateDoc,getDoc,writeBatch,serverTimestamp} from 'firebase/firestore';
let env;
before(async()=>{env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});});
after(async()=>env?.cleanup());
beforeEach(async()=>{
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of ['super_admin','owner','manager','inventory_manager','cashier'])await setDoc(doc(db,'users',role),{role,status:'active'});
  await setDoc(doc(db,'inventoryBatches','batch'),{productId:'product',quantityReceived:10,remainingQty:8,status:'active',lastMovementId:'initial',updatedBy:'manager'});
  await setDoc(doc(db,'posStockBatches','batch'),{productId:'product',remainingQty:8,status:'active',lastMovementId:'initial'});
  await setDoc(doc(db,'inventoryMovements','prior-issue'),{type:'manual_issue',batchId:'batch',productId:'product',quantity:1,createdBy:'manager'});
 });
});
function movement(db,id,type){return {type,batchId:'batch',productId:'product',quantity:1,createdBy:id};}
function deduction(db,uid,id,type,create=true){const batch=writeBatch(db);if(create)batch.set(doc(db,'inventoryMovements',id),movement(db,uid,type));batch.update(doc(db,'inventoryBatches','batch'),{remainingQty:7,lastMovementId:id,updatedBy:uid,updatedAt:serverTimestamp()});batch.update(doc(db,'posStockBatches','batch'),{remainingQty:7,lastMovementId:id,updatedAt:serverTimestamp()});return batch.commit();}
it('denies manual issue movement creation and formerly valid atomic deduction for management and inventory',async()=>{
 for(const uid of ['super_admin','owner','manager','inventory_manager']){
  const db=env.authenticatedContext(uid).firestore();
  await assertFails(setDoc(doc(db,'inventoryMovements','manual-'+uid),movement(db,uid,'manual_issue')));
  await assertFails(deduction(db,uid,'manual-batch-'+uid,'manual_issue'));
  await assertSucceeds(getDoc(doc(db,'inventoryBatches','batch')));
 }
});
it('denies attempt to reuse a prior server issue movement for POS or paired ledger decrement',async()=>{
 const db=env.authenticatedContext('manager').firestore();
 await assertFails(updateDoc(doc(db,'posStockBatches','batch'),{remainingQty:7,lastMovementId:'prior-issue',updatedAt:serverTimestamp()}));
 await assertFails(deduction(db,'manager','prior-issue','manual_issue',false));
 await assertSucceeds(getDoc(doc(db,'inventoryMovements','prior-issue')));
});
it('preserves existing management physical count adjustment path and unrelated movement create',async()=>{
 const db=env.authenticatedContext('manager').firestore();
 await assertSucceeds(deduction(db,'manager','physical-count','physical_count_adjustment'));
 await assertSucceeds(setDoc(doc(db,'inventoryMovements','legacy-inward'),{...movement(db,'manager','purchase_inward'),quantity:2}));
});
