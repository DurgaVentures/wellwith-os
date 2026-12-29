import {test} from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';import {doc,collection,getDoc,getDocs,setDoc,updateDoc,deleteDoc} from 'firebase/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:18511');
test('unchanged production rules deny all direct access to invoice automation server records',async()=>{
 const e=await initializeTestEnvironment({projectId:'demo-wa-invoice-rules',firestore:{host:'127.0.0.1',port:18511,rules:readFileSync(new URL('../../firestore.rules',import.meta.url),'utf8')}});
 const roles=['super_admin','owner','manager','telecaller','marketing','cashier','dispatch','hr','inventory_manager','accounts'];
 const paths=['whatsappInvoiceConfig','whatsappInvoicePermissions','whatsappInvoicePermissionReceipts','whatsappInvoiceIntake','whatsappInvoiceStops','whatsappInvoiceOutbox','whatsappInvoiceOriginals','whatsappInvoiceSendAttempts','whatsappInvoiceProviderMessages','whatsappInvoicePermissionAssignments','whatsappInvoiceSalePermissions','customerStoreCommunicationPreferences','whatsappReviewedTemplateSubmissions','whatsappMediaTemplateSubmissions'];
 try{
  await e.withSecurityRulesDisabled(async c=>{const db=c.firestore();await Promise.all([...roles.map(role=>setDoc(doc(db,'users',role),{status:'active',role})),...paths.map(path=>setDoc(doc(db,path,'fixture'),{state:'fixture'})),setDoc(doc(db,'whatsappInvoicePermissions/fixture/history/1'),{state:'granted'}),setDoc(doc(db,'customerStoreCommunicationPreferences/fixture/history/1'),{choices:{appOrder:false}})]);});
  for(const c of [...roles.map(role=>e.authenticatedContext(role,{role})),e.authenticatedContext('fixture-customer',{role:'customer',customerId:'fixture'}),e.authenticatedContext('customer_fixture',{wellwithCustomer:true,customerId:'fixture'}),e.unauthenticatedContext()]){
   const db=c.firestore();
   for(const path of paths){const r=doc(db,path,'fixture');await assertFails(getDoc(r));await assertFails(getDocs(collection(db,path)));await assertFails(setDoc(doc(db,path,'new'),{state:'granted'}));await assertFails(updateDoc(r,{enabled:true}));await assertFails(deleteDoc(r));}
   const history=doc(db,'whatsappInvoicePermissions/fixture/history/1');await assertFails(getDoc(history));await assertFails(updateDoc(history,{state:'granted'}));await assertFails(deleteDoc(history));
   const consentHistory=doc(db,'customerStoreCommunicationPreferences/fixture/history/1');await assertFails(getDoc(consentHistory));await assertFails(setDoc(doc(db,'customerStoreCommunicationPreferences/fixture/history/2'),{choices:{appOrder:true}}));await assertFails(updateDoc(consentHistory,{choices:{appOrder:true}}));await assertFails(deleteDoc(consentHistory));
  }
 }finally{await e.cleanup();}
});
