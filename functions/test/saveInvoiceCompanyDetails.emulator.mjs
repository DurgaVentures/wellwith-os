import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {saveInvoiceCompanyDetails}=await import('../lib/settings/saveInvoiceCompanyDetails.js');
initializeApp({projectId:'demo-company-details-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['accounts','accounts','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status});
const ref=db.doc('businessSettings/invoice'),original={legalName:'Synthetic company',stateCode:'29',activeExhibition:{enabled:true,name:'Synthetic exhibition'},printerBaudRate:9600,invoiceFooter:'Synthetic footer',sequenceSettings:{marker:'preserve'}};await ref.set(original);
const input={requestId:randomUUID(),expectedVersion:'legacy',legalName:'Synthetic New Company',gstin:'29ABCDE1234F1Z5',address:'Synthetic address',phone:'',stateCode:'29',stateName:'Karnataka'};
const run=(data,uid='owner')=>saveInvoiceCompanyDetails.run({data,auth:uid?{uid}:undefined});
test('owner/super admin only, unauthorized requests do not write',async()=>{
 await assert.rejects(run(input,''),{code:'unauthenticated'});
 for(const uid of ['manager','accounts','inactive','missing'])await assert.rejects(run(input,uid),{code:'permission-denied'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('exact company fields only and bounded valid identity; no sequence mutation',async()=>{
 for(const data of [{...input,stateCode:'1'},{...input,gstin:'01ABCDE1234F1Z5'},{...input,address:''},{...input,sequenceSettings:{marker:'bad'}},{...input,activeExhibition:{enabled:false}},{...input,updatedBy:'admin'}])await assert.rejects(run(data),{code:'invalid-argument'});
 assert.deepEqual((await ref.get()).data(),original);
});
test('both existing authorized roles can save; preserve all unrelated settings',async()=>{
 for(const uid of ['admin','owner']){
  const v=(await ref.get()).data().updatedAt;const expectedVersion=v?String(v.seconds)+':'+String(v.nanoseconds):'legacy';
  assert.equal((await run({...input,requestId:randomUUID(),expectedVersion},uid)).saved,true);
  const d=(await ref.get()).data();assert.equal(d.legalName,input.legalName);assert.equal(d.gstin,input.gstin);assert.equal(d.updatedBy,uid);
  assert.deepEqual(d.activeExhibition,original.activeExhibition);assert.deepEqual(d.sequenceSettings,original.sequenceSettings);assert.equal(d.printerBaudRate,9600);assert.equal(d.invoiceFooter,original.invoiceFooter);
 }
 assert.equal((await db.collection('sales').get()).size,0);
});

test('exact retries do not overwrite subsequent changes; stale update rejected',async()=>{
 const v=(await ref.get()).data().updatedAt,expectedVersion=String(v.seconds)+':'+String(v.nanoseconds);
 const d={...input,requestId:randomUUID(),expectedVersion};
 const r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);
 const next=(await ref.get()).data().updatedAt;
 const newer={...input,requestId:randomUUID(),expectedVersion:String(next.seconds)+':'+String(next.nanoseconds),legalName:'Newer synthetic company'};
 await run(newer,'admin');
 assert.equal((await run(d)).replayed,true);
 assert.equal((await ref.get()).data().legalName,newer.legalName);
 await assert.rejects(run({...d,legalName:'Changed'}),{code:'already-exists'});
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
});
