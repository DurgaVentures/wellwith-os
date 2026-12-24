import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {reviewExpense}=await import('../lib/expenses/reviewExpense.js');
initializeApp({projectId:'demo-expense-review-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['manager','manager','active'],['owner','owner','active'],['accounts','accounts','active'],['cashier','cashier','active'],['inactive','manager','inactive']])await db.doc('users/'+uid).set({role,status,displayName:uid});
const ref=db.doc('expenses/e1'),noProof=db.doc('expenses/e2');
const stamp=Timestamp.fromMillis(1000);
const expense={createdAt:stamp,expenseNo:'SYN-1',reviewStatus:'pending_review',totalAmount:100,paidAmount:80,outstandingAmount:20,paymentReference:'SYNREF',description:'Synthetic expense',createdBy:'cashier'};
await ref.set(expense);await noProof.set({...expense,paymentReference:'',supplierInvoiceNo:'',attachmentUrl:'',reviewStatus:'awaiting_document'});
const run=(data,uid='manager')=>reviewExpense.run({data,auth:uid?{uid}:undefined});
const input=(extra={})=>({expenseId:'e1',requestId:randomUUID(),action:'approved',reason:'',expectedVersion:{seconds:stamp.seconds,nanoseconds:stamp.nanoseconds},...extra});
test('role and payload denial, no review or history writes',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({action:'rejected',reason:'bad'}),input({action:'paid'}),input({totalAmount:1}),input({expenseId:'a/b'})])await assert.rejects(run(d),{code:'invalid-argument'});
 assert.deepEqual((await ref.get()).data(),expense);assert.equal((await db.collection('expenseReviewHistory').get()).size,0);
});
test('approval without supporting proof denied',async()=>{
 await assert.rejects(run(input({expectedVersion:{seconds:0,nanoseconds:0}}),'accounts'),{code:'failed-precondition'});
 await assert.rejects(run(input({expenseId:'e2'}),'accounts'),{code:'failed-precondition'});
 assert.equal((await noProof.get()).data().reviewStatus,'awaiting_document');
 assert.equal((await db.collection('expenseReviewHistory').get()).size,0);
});
test('concurrent approval same request applies once, immutable history and monetary fields preserved',async()=>{
 const d=input(),rs=await Promise.all([run(d,'accounts'),run(d,'accounts')]);
 assert.equal(rs.filter(x=>!x.replayed).length,1);
 const updated=(await ref.get()).data();assert.equal(updated.reviewStatus,'approved');assert.equal(updated.reviewedBy,'accounts');assert.equal(updated.totalAmount,100);assert.equal(updated.paidAmount,80);assert.equal(updated.outstandingAmount,20);
 const history=await db.collection('expenseReviewHistory').get();assert.equal(history.size,1);assert.equal(history.docs[0].data().createdBy,'accounts');
 await assert.rejects(run({...d,action:'rejected',reason:'Mismatch evidence'},'accounts'),{code:'already-exists'});
 await assert.rejects(run(input({action:'rejected',reason:'Mismatch evidence'}),'manager'),{code:'failed-precondition'});
});
test('rejection allowed with reason; no payment or amount change',async()=>{
 const result=await run(input({expenseId:'e2',action:'rejected',reason:'Evidence missing'}),'owner');assert.equal(result.status,'rejected');
 const data=(await noProof.get()).data();assert.equal(data.reviewNote,'Evidence missing');assert.equal(data.totalAmount,100);assert.equal(data.paidAmount,80);assert.equal(data.outstandingAmount,20);
});
