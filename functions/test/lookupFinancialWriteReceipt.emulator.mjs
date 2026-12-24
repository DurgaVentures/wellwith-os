import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {lookupFinancialWriteReceipt}=await import('../lib/books/lookupFinancialWriteReceipt.js');
initializeApp({projectId:'demo-customer-recovery-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['other','accounts','active'],['manager','manager','active'],['owner','owner','active'],['inactive','owner','inactive'],['cashier','cashier','active']])await db.doc('users/'+uid).set({role,status});
const id=(uid,requestId)=>createHash('sha256').update(uid+':'+requestId.toLowerCase()).digest('hex');
const run=(kind,requestId,uid='accounts',extra={})=>lookupFinancialWriteReceipt.run({data:{kind,requestId,...extra},auth:uid?{uid}:undefined});
test('narrow customer only, valid role and schema',async()=>{
 const request=randomUUID();await assert.rejects(run('customerReceipt',request,''),{code:'unauthenticated'});
 for(const uid of ['inactive','cashier','missing'])await assert.rejects(run('customerReceipt',request,uid),{code:'permission-denied'});
 for(const kind of ['supplierPayment','journalEntry','users'])await assert.rejects(run(kind,request),{code:'invalid-argument'});
 await assert.rejects(run('customerReceipt',request,'manager',{uid:'accounts'}),{code:'invalid-argument'});
 assert.deepEqual(await run('customerReceipt',request,'manager'),{status:'unconfirmed'});
});
test('only own receipt, minimal data, no writes',async()=>{
 const request=randomUUID(),ref=db.collection('customerReceiptRequests').doc(id('accounts',request));const before={uid:'accounts',digest:'0'.repeat(64),receiptNo:'CR-SYN',secret:'synthetic-must-not-return',total:12};
 await ref.set(before);
 assert.deepEqual(await run('customerReceipt',request),{status:'committed',reference:'CR-SYN'});
 assert.deepEqual(await run('customerReceipt',request,'other'),{status:'unconfirmed'});
 assert.deepEqual(await run('customerReceipt',randomUUID()),{status:'unconfirmed'});
 assert.deepEqual((await ref.get()).data(),before);
});
test('malformed receipt fails closed',async()=>{
 const request=randomUUID(),ref=db.collection('customerReceiptRequests').doc(id('accounts',request));
 await ref.set({uid:'other',digest:'0'.repeat(64),receiptNo:'CR-SYN'});
 await assert.rejects(run('customerReceipt',request),{code:'failed-precondition'});
});
