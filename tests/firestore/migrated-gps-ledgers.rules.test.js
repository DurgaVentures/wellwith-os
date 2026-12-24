import {after,before,describe,it} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,writeBatch,getDocs,collection,serverTimestamp} from 'firebase/firestore';

let env;
const roles=['super_admin','owner','manager','accounts','inventory_manager','hr','cashier','telecaller','dispatch','marketing','inactive'];
const finance=['super_admin','owner','manager','accounts'];
const supplierReaders=[...finance,'inventory_manager'];
const geoListReaders=['super_admin','owner','hr'];
const collections=['suppliers','supplierPayments','customerReceipts','attendanceSettings'];
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
   const db=ctx.firestore();
   for(const role of roles)await setDoc(doc(db,'users',role),{role:role==='inactive'?'owner':role,status:role==='inactive'?'inactive':'active'});
   await setDoc(doc(db,'suppliers','existing'),{name:'Synthetic supplier',status:'active'});
   await setDoc(doc(db,'supplierPayments','existing'),{supplierId:'existing',purchaseInvoiceId:'invoice',amount:20,createdBy:'owner'});
   await setDoc(doc(db,'customerReceipts','existing'),{customerId:'synthetic',saleId:'synthetic',amount:20,createdBy:'owner'});
   await setDoc(doc(db,'attendanceSettings','store'),{latitude:12,longitude:74,radiusMeters:100,updatedBy:'owner'});
   await setDoc(doc(db,'purchaseInvoices','invoice'),{supplierId:'existing',totalAmount:100,paidAmount:0,balanceDue:100,netBalanceDue:100,paymentStatus:'unpaid',purchaseReturnAmount:0,status:'active'});
 });
});
after(async()=>env?.cleanup());
describe('migrated GPS, supplier master and ledger records are callable-only',()=>{
 for(const role of roles){
   it(role+' retains existing read policies and cannot directly mutate migrated records',async()=>{
     const db=env.authenticatedContext(role).firestore();
     await (supplierReaders.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'suppliers','existing')));
     for(const c of ['supplierPayments','customerReceipts'])await (finance.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,c,'existing')));
     await assertSucceeds(getDoc(doc(db,'attendanceSettings','store')));
     await (geoListReaders.includes(role)?assertSucceeds:assertFails)(getDocs(collection(db,'attendanceSettings')));
     for(const c of collections){
       const existing=c==='attendanceSettings'?'store':'existing';
       await assertFails(setDoc(doc(db,c,'new_'+role),{createdBy:role,updatedBy:role,createdAt:serverTimestamp(),latitude:12,longitude:74,radiusMeters:100}));
       await assertFails(updateDoc(doc(db,c,existing),{updatedBy:role,updatedAt:serverTimestamp()}));
       await assertFails(deleteDoc(doc(db,c,existing)));
     }
     await assertFails(setDoc(doc(db,'attendanceSettings','store'),{latitude:12.1,longitude:74,radiusMeters:150,updatedBy:role}));
   });
 }
 it('denies the former supplier payment atomic browser transaction and linked replay',async()=>{
   const db=env.authenticatedContext('owner').firestore();
   const invoice=doc(db,'purchaseInvoices','invoice');
   const batch=writeBatch(db);
   batch.update(invoice,{paidAmount:20,balanceDue:80,netBalanceDue:80,paymentStatus:'partial',lastPaymentId:'new',updatedBy:'owner'});
   batch.set(doc(db,'supplierPayments','new'),{supplierId:'existing',purchaseInvoiceId:'invoice',amount:20,createdBy:'owner'});
   await assertFails(batch.commit());
   await assertFails(updateDoc(invoice,{paidAmount:20,balanceDue:80,netBalanceDue:80,paymentStatus:'partial',lastPaymentId:'existing',updatedBy:'owner'}));
   assert.equal((await getDoc(invoice)).data().paidAmount,0);
 });
 it('anonymous users cannot read or write these collections',async()=>{
   const db=env.unauthenticatedContext().firestore();
   for(const c of collections){
     const id=c==='attendanceSettings'?'store':'existing';
     await assertFails(getDoc(doc(db,c,id)));
     await assertFails(updateDoc(doc(db,c,id),{updatedBy:'anonymous'}));
   }
 });
});
