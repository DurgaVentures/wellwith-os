import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {lookupFinancialWriteReceipt}=await import('../lib/books/lookupFinancialWriteReceipt.js');
initializeApp({projectId:'demo-finance-recovery-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['other','accounts','active'],['manager','manager','active'],['owner','owner','active'],['inactive','owner','inactive'],['cashier','cashier','active']])await db.doc('users/'+uid).set({role,status});
const id=(uid,requestId)=>createHash('sha256').update(uid+':'+requestId.toLowerCase()).digest('hex');
const run=(kind,requestId,uid='accounts',extra={})=>lookupFinancialWriteReceipt.run({data:{kind,requestId,...extra},auth:uid?{uid}:undefined});
const fixtures=[['supplierPayment','supplierPaymentRequests','paymentNo','SP-SYNTHETIC'],['customerReceipt','customerReceiptRequests','receiptNo','CR-SYNTHETIC'],['journalEntry','journalEntryRequests','entryNo','JV-SYNTHETIC']];
test('active role and strict mode/request schema, no caller-supplied uid or collection',async()=>{
 const request=randomUUID();await assert.rejects(run('journalEntry',request,''),{code:'unauthenticated'});
 for(const uid of ['manager','inactive','cashier'])await assert.rejects(run('supplierPayment',request,uid),{code:'permission-denied'});
 await assert.rejects(run('journalEntry',request,'manager'),{code:'permission-denied'});
 await assert.rejects(run('users',request),{code:'invalid-argument'});
 await assert.rejects(run('customerReceipt',request,'manager',{uid:'accounts'}),{code:'invalid-argument'});
 assert.deepEqual(await run('customerReceipt',request,'manager'),{status:'unconfirmed'});
});
test('only own immutable receipt; missing not definitive; minimal status and code; no writes',async()=>{
 for(const [kind,collection,key,reference] of fixtures){
  const request=randomUUID(),ref=db.collection(collection).doc(id('accounts',request));const before={uid:'accounts',digest:'0'.repeat(64),[key]:reference,secret:'synthetic-must-not-return',total:12};
  await ref.set(before);
  assert.deepEqual(await run(kind,request),{status:'committed',reference});
  assert.deepEqual(await run(kind,request,'other'),{status:'unconfirmed'});
  assert.deepEqual(await run(kind,randomUUID()),{status:'unconfirmed'});
  assert.deepEqual((await ref.get()).data(),before);
 }
});
test('malformed receipt fails closed without disclosing another operator',async()=>{
 const request=randomUUID(),ref=db.collection('journalEntryRequests').doc(id('accounts',request));
 await ref.set({uid:'other',digest:'0'.repeat(64),entryNo:'JV-SYNTHETIC'});
 await assert.rejects(run('journalEntry',request),{code:'failed-precondition'});
});
