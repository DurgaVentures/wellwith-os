import {after,before,describe,it} from 'node:test';
import fs from 'node:fs';
import {initializeTestEnvironment,assertFails,assertSucceeds} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDoc,updateDoc,deleteDoc,serverTimestamp,writeBatch} from 'firebase/firestore';
let env;
const roles=['super_admin','owner','manager','accounts','inventory_manager','hr','cashier','telecaller','dispatch','marketing','inactive'];
const inventory=['super_admin','owner','manager','inventory_manager'];
const finance=['super_admin','owner','manager','accounts'];
const purchase=[...new Set([...inventory,...finance])];
const purchases=['purchaseOrders','purchaseOrderLineProgress','purchaseOrderReceipts','purchaseOrderGoodsReceiptProgress','purchaseInvoices','supplierDebitNotes','purchaseReturns','purchaseReceiptProgress','purchaseGoodsReceipts'];
const retired=[...purchases,'purchaseInvoiceAudit','inventoryCounts','journalEntries','products','auditLogs'];
before(async()=>{
 env=await initializeTestEnvironment({projectId:'wellwith-os-rules-test',firestore:{rules:fs.readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8'),host:'127.0.0.1',port:8080}});
 await env.clearFirestore();
 await env.withSecurityRulesDisabled(async ctx=>{
  const db=ctx.firestore();
  for(const role of roles)await setDoc(doc(db,'users',role),{role:role==='inactive'?'owner':role,status:role==='inactive'?'inactive':'active',uid:role,displayName:role,email:role+'@example.test'});
  for(const c of retired)await setDoc(doc(db,c,'existing'),{name:'Synthetic fixture',createdBy:'owner',updatedBy:'owner'});
  await setDoc(doc(db,'suppliers','supplier'),{name:'Synthetic supplier',status:'active'});
  await setDoc(doc(db,'productCategories','unused'),{name:'Unused'});
  await setDoc(doc(db,'businessSettings','warehouseLocations'),{locations:[]});
  await setDoc(doc(db,'businessSettings','invoice'),{legalName:'Synthetic business'});
  await setDoc(doc(db,'crmDailyTargets','telecaller'),{calls:20});
 });
});
after(async()=>env?.cleanup());
describe('retire only proven callable-backed purchase, product and admin writes',()=>{
 for(const role of roles){
  it(role+' retains exact reads and cannot directly mutate retired collections',async()=>{
   const db=env.authenticatedContext(role).firestore();
   for(const c of purchases)await (purchase.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,c,'existing')));
   await (finance.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'purchaseInvoiceAudit','existing')));
   await (inventory.includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'inventoryCounts','existing')));
   await (['super_admin','owner','accounts'].includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'journalEntries','existing')));
   await (role!=='inactive'?assertSucceeds:assertFails)(getDoc(doc(db,'products','existing')));
   await (role==='super_admin'?assertSucceeds:assertFails)(getDoc(doc(db,'auditLogs','existing')));
   await assertSucceeds(getDoc(doc(db,'users',role)));
   await (role!=='inactive'?assertSucceeds:assertFails)(getDoc(doc(db,'businessSettings','warehouseLocations')));
   await (role!=='inactive'?assertSucceeds:assertFails)(getDoc(doc(db,'businessSettings','invoice')));
   await (['super_admin','owner','manager','marketing','telecaller'].includes(role)?assertSucceeds:assertFails)(getDoc(doc(db,'crmDailyTargets','telecaller')));
   for(const c of retired){
    await assertFails(setDoc(doc(db,c,'new_'+role),{createdBy:role,updatedBy:role,name:'Synthetic',createdAt:serverTimestamp()}));
    await assertFails(updateDoc(doc(db,c,'existing'),{updatedBy:role,name:'Changed'}));
    await assertFails(deleteDoc(doc(db,c,'existing')));
   }
   await (role!=='inactive'?assertSucceeds:assertFails)(getDoc(doc(db,'productCategories','unused')));
   await assertFails(deleteDoc(doc(db,'productCategories','unused')));
   await assertFails(setDoc(doc(db,'productCategories','new_'+role),{name:'New category'}));
   await assertFails(updateDoc(doc(db,'productCategories','unused'),{name:'Updated category'}));
   await assertFails(updateDoc(doc(db,'users','cashier'),{displayName:'Changed',updatedBy:role}));
   await assertFails(setDoc(doc(db,'businessSettings','warehouseLocations'),{locations:[],updatedBy:role}));
   await assertFails(updateDoc(doc(db,'businessSettings','invoice'),{legalName:'Changed',updatedBy:role}));
   await assertFails(setDoc(doc(db,'businessSettings','invoice'),{legalName:'Changed',updatedBy:role}));
   await assertFails(setDoc(doc(db,'crmDailyTargets','telecaller'),{calls:1,positive:1,followUps:1,onlineOrders:1,updatedBy:role,updatedAt:serverTimestamp()}));
  });
 }
 it('formerly valid purchase order, manual journal, stock count, product and linked user-audit writes now fail closed',async()=>{
  const db=env.authenticatedContext('super_admin').firestore();
  await assertFails(setDoc(doc(db,'purchaseOrders','po'),{poNo:'PO-SYNTHETIC',supplierId:'supplier',supplierName:'Synthetic supplier',items:[{productId:'existing',qty:1}],grandTotal:100,status:'draft',createdBy:'super_admin'}));
  await assertFails(setDoc(doc(db,'journalEntries','manual'),{source:'manual',status:'posted',entryDate:'2026-12-24',description:'Synthetic',lines:[{debit:1,credit:0},{debit:0,credit:1}],totalDebit:1,totalCredit:1,createdBy:'super_admin'}));
  await assertFails(setDoc(doc(db,'inventoryCounts','submitted'),{status:'submitted',createdBy:'super_admin'}));
  await assertFails(setDoc(doc(db,'products','new-product'),{name:'Synthetic product',status:'active'}));
  const batch=writeBatch(db);
  batch.set(doc(db,'users','new-staff'),{uid:'new-staff',displayName:'Synthetic staff',email:'staff@example.test',role:'cashier',status:'active',createdBy:'super_admin',lastAdminAuditId:'new-audit'});
  batch.set(doc(db,'auditLogs','new-audit'),{entityType:'user',entityId:'new-staff',entityLabel:'Synthetic staff',summary:'Created',actorUid:'super_admin',actorName:'Synthetic admin',action:'profile_created',createdBy:'super_admin'});
  await assertFails(batch.commit());
 });
 it('formerly valid unused-category delete is denied; unrelated owner settings remain unchanged',async()=>{
  const db=env.authenticatedContext('inventory_manager').firestore();
  await assertFails(deleteDoc(doc(db,'productCategories','unused')));
  const owner=env.authenticatedContext('owner').firestore();
  await assertSucceeds(setDoc(doc(owner,'businessSettings','unrelatedFixture'),{name:'Synthetic'}));
  await env.withSecurityRulesDisabled(async ctx=>deleteDoc(doc(ctx.firestore(),'businessSettings','invoice')));
  await assertFails(setDoc(doc(owner,'businessSettings','invoice'),{legalName:'Synthetic'}));
 });
});
