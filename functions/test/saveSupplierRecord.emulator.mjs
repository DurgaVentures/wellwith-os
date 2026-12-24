import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {saveSupplierRecord,validateSupplierForm} from '../lib/suppliers/saveSupplierRecord.js';

assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
initializeApp({projectId:'demo-supplier-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const run=async(value,supplierId='',uid='accounts',expected=undefined,requestId=randomUUID())=>{
 const current=supplierId?(await db.doc('suppliers/'+supplierId).get()).data():null;
 const before=supplierId?(expected??Object.fromEntries(Object.keys(value).map(k=>[k,current?.[k]??value[k]]))):null;
 return saveSupplierRecord.run({data:{supplierId,form:value,before,requestId},auth:uid?{uid}:undefined});
};
const form=(patch={})=>({name:'Synthetic supplier',contactPerson:'Test person',mobile:'+91 98765 43210',whatsappNumber:'',email:'supplier@example.test',gstin:'29ABCDE1234F1Z5',type:'distributor',address:'Demo address',city:'Mangalore',state:'Karnataka',stateCode:'29',pincode:'575002',paymentTermsDays:30,openingBalance:123.45,openingBalanceDate:'2026-12-01',notes:'Synthetic record',...patch});
const count=async(c)=>(await db.collection(c).get()).size;
for(const role of ['accounts','inventory_manager','manager','owner','super_admin','cashier','telecaller','hr','marketing','dispatch'])
 await db.doc('users/'+role).set({role,status:'active'});
await db.doc('users/inactive').set({role:'accounts',status:'inactive'});
test('valid form normalization preserves signed opening balance and existing GST requirements',()=>{
 const normalized=validateSupplierForm(form({openingBalance:-123.45}));
 assert.equal(normalized.mobileNormalized,'9876543210');
 assert.equal(normalized.whatsappNumber,'');assert.equal(normalized.gstin,'29ABCDE1234F1Z5');
 assert.equal(normalized.openingBalance,-123.45);assert.equal(normalized.openingBalanceDate,'2026-12-01');
 for(const patch of [{name:''},{mobile:'1234'},{gstin:'invalid'},{stateCode:'07'},{gstin:'',stateCode:'AB'},{type:'arbitrary'},{email:'invalid'},{whatsappNumber:'123'},{openingBalance:Infinity},{openingBalanceDate:''},{paymentTermsDays:-1},{createdBy:'forged'}])
   assert.throws(()=>validateSupplierForm(form(patch)),{code:'invalid-argument'});
});
test('inactive and unauthorized roles cannot write any supplier or identity lock',async()=>{
 await assert.rejects(run(form(),'',''),{code:'unauthenticated'});
 for(const uid of ['missing','inactive','cashier','telecaller','hr','marketing','dispatch'])
   await assert.rejects(run(form(),'',uid),{code:'permission-denied'});
 assert.equal(await count('suppliers'),0);assert.equal(await count('supplierIdentityLocks'),0);
});
test('concurrent identical requests and duplicate GSTIN/mobile cannot create duplicate suppliers',async()=>{
 const results=await Promise.allSettled([run(form(),'','accounts'),run(form({mobile:'9876543210'}),'','inventory_manager')]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(results.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 assert.equal(await count('suppliers'),1);assert.equal(await count('supplierIdentityLocks'),2);
 await assert.rejects(run(form({mobile:'9876543211'}),'','manager'),{code:'already-exists'});
 await assert.rejects(run(form({gstin:''}),'','owner'),{code:'already-exists'});
 const original=(await db.collection('suppliers').get()).docs[0];
 assert.match(original.get('supplierCode'),/^SUP-/);assert.equal(original.get('status'),'active');
 await db.doc('supplierPayments/synthetic').set({supplierId:original.id,amount:100});
 const beforeLedger=(await db.doc('supplierPayments/synthetic').get()).data();
 await run(form({name:'Renamed supplier',mobile:'9876543212',gstin:'',openingBalance:-50}),original.id,'owner');
 const edited=(await original.ref.get()).data();
 assert.equal(edited.name,'Renamed supplier');assert.equal(edited.openingBalance,-50);assert.equal(edited.createdBy,original.get('createdBy'));assert.equal(edited.supplierCode,original.get('supplierCode'));
 assert.deepEqual((await db.doc('supplierPayments/synthetic').get()).data(),beforeLedger);
 // An identity released by a legitimate edit can be reused; stale lock
 // ownership is checked against current supplier records before reassignment.
 const newSupplier=await run(form(),'','super_admin');
 assert.notEqual(newSupplier.supplierId,original.id);assert.equal(await count('suppliers'),2);
 await assert.rejects(run(form({mobile:'9876543212',gstin:''}),newSupplier.supplierId,'owner'),{code:'already-exists'});
 await assert.rejects(run(form(),'missing-id','accounts'),{code:'not-found'});
 const oldReview=Object.fromEntries(Object.keys(form()).map(k=>[k,edited[k]]));
 await run(form({name:'Newer supplier',mobile:'9876543212',gstin:'',openingBalance:-60}),original.id,'owner');
 await assert.rejects(run(form({name:'Stale supplier',mobile:'9876543212',gstin:'',openingBalance:5}),original.id,'owner',oldReview),{code:'failed-precondition'});
 assert.equal((await original.ref.get()).get('openingBalance'),-60);
 const unique=form({mobile:'9000000000',gstin:''}),request=randomUUID();
 const retries=await Promise.all([run(unique,'','accounts',undefined,request),run(unique,'','accounts',undefined,request)]);
 assert.equal(retries[0].supplierId,retries[1].supplierId);assert.equal(retries.filter(v=>!v.replayed).length,1);
 await assert.rejects(run({...unique,name:'Changed request'},'','accounts',undefined,request),{code:'already-exists'});
 await db.doc('suppliers/legacy-format').set({name:'Synthetic legacy',mobile:'+91 90000 00001',gstin:'',status:'active'});
 await assert.rejects(run(form({mobile:'9000000001',gstin:''}),'','accounts'),{code:'already-exists'});
});
