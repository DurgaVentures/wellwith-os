import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,writeBatch} from 'firebase/firestore';

let env;
const roles=['super_admin','owner','manager','inventory_manager','accounts','cashier','dispatch','marketing','hr','telecaller','inactive'];
const finance=['super_admin','owner','manager','accounts'];
const inventoryReaders=[...finance,'inventory_manager'];
const financialCollections=['salesReturns','salesReturnProgress','customerCreditNotes'];
const stockCollections=['rtoStockReceipts','rtoStockReceiptProgress'];
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   for(const role of roles)await setDoc(doc(db,'users',role),{role:role==='inactive'?'owner':role,status:role==='inactive'?'inactive':'active'});
   for(const c of [...financialCollections,...stockCollections])await setDoc(doc(db,c,'existing'),{saleId:'sale',batchId:'batch',sourceMovementId:'source',sourceQuantity:5,quantity:1,returnedQty:1,receivedQty:1,totalAmount:10,restockStatus:'restocked',disposition:'saleable',inventoryMovementId:'return-movement',createdBy:'owner'});
   await setDoc(doc(db,'sales','sale'),{invoiceNo:'INV-SYNTHETIC',status:'completed',total:100,paidAmount:100,balanceDue:0,netBalanceDue:0,creditNoteAmount:0,customerCreditBalance:0,paymentStatus:'paid',paymentMode:'Cash',createdBy:'owner'});
   await setDoc(doc(db,'inventoryMovements','return-movement'),{type:'customer_return_in',batchId:'batch',quantity:1,createdBy:'owner'});
   for(const c of ['inventoryBatches','posStockBatches'])await setDoc(doc(db,c,'batch'),{productId:'synthetic',remainingQty:2,quantityReceived:5,status:'active'});
 });
});
after(async()=>env?.cleanup());
describe('paired return receipts and allocations are server-only',()=>{
 for(const role of roles){
   it(role+' retains read policies and cannot mutate return/credit records',async()=>{
     const db=env.authenticatedContext(role).firestore();
     for(const c of financialCollections){
       await (finance.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,c,'existing')));
       await assertFails(setDoc(doc(db,c,'new_'+role),{saleId:'sale',sourceMovementId:'source',quantity:1,totalAmount:10,createdBy:role}));
       await assertFails(updateDoc(doc(db,c,'existing'),{returnedQty:2,updatedBy:role}));
     }
     for(const c of stockCollections){
       await (inventoryReaders.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,c,'existing')));
       await assertFails(setDoc(doc(db,c,'new_'+role),{saleId:'sale',sourceMovementId:'source',quantity:1,createdBy:role}));
       await assertFails(updateDoc(doc(db,c,'existing'),{receivedQty:2,updatedBy:role}));
     }
     for(const type of ['customer_return_in','customer_return_quarantine']){
       await assertFails(setDoc(doc(db,'inventoryMovements',type+'_'+role),{type,batchId:'batch',quantity:1,createdBy:role}));
     }
   });
 }
 it('denies replay of older return movement and credit note on stock or sales balance',async()=>{
   const db=env.authenticatedContext('owner').firestore();
   await assertFails(updateDoc(doc(db,'posStockBatches','batch'),{remainingQty:3,lastMovementId:'return-movement'}));
   const batch=writeBatch(db);
   batch.update(doc(db,'posStockBatches','batch'),{remainingQty:3,lastMovementId:'return-movement'});
   batch.update(doc(db,'inventoryBatches','batch'),{remainingQty:3,lastMovementId:'return-movement',lastSalesReturnId:'existing',updatedBy:'owner'});
   await assertFails(batch.commit());
   await assertFails(updateDoc(doc(db,'sales','sale'),{creditNoteAmount:10,balanceDue:0,netBalanceDue:0,customerCreditBalance:10,paymentStatus:'paid',lastCreditNoteId:'existing',updatedBy:'owner'}));
   assert.equal((await getDoc(doc(db,'posStockBatches','batch'))).data().remainingQty,2);
   assert.equal((await getDoc(doc(db,'sales','sale'))).data().creditNoteAmount,0);
 });
 it('preserves separately authorized ordinary sales and supplier-return movement records',async()=>{
   const cashier=env.authenticatedContext('cashier').firestore();
   await assertSucceeds(setDoc(doc(cashier,'inventoryMovements','ordinary_sale'),{type:'sales_out',batchId:'batch',quantity:1,createdBy:'cashier'}));
   const manager=env.authenticatedContext('inventory_manager').firestore();
   await assertSucceeds(setDoc(doc(manager,'inventoryMovements','ordinary_supplier_return'),{type:'supplier_return',batchId:'batch',quantity:1,createdBy:'inventory_manager'}));
 });
});
