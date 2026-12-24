import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {saveExpenseEntry}=await import('../lib/expenses/saveExpenseEntry.js');
initializeApp({projectId:'demo-expense-entry-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role] of [['owner','owner'],['accounts','accounts'],['manager','manager'],['cashier','cashier']])await db.doc('users/'+uid).set({role,status:'active'});
await db.doc('expenseCategories/c').set({businessUnit:'store',category:'Utilities',subcategories:['Power']});
await db.doc('expenseCategories/ex').set({businessUnit:'exhibition',category:'Travel',subcategories:[]});
await db.doc('exhibitionEvents/event').set({eventName:'Synthetic exhibition'});
const form={date:'2026-12-24',unit:'store',categoryId:'c',subcategory:'Power',exhibitionId:'',description:'Synthetic expense',amount:100.25,supplierInvoiceNo:'SYN-INVOICE',paymentReference:'SYN-REF'};
const input=(extra={})=>({requestId:randomUUID(),mode:'create',expenseId:'',expected:null,form:{...form,...extra}});
const run=(d,uid='accounts')=>saveExpenseEntry.run({data:d,auth:uid?{uid}:undefined});
test('permission, amount, date, category and exhibition validated before expense/sequence allocation',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 await assert.rejects(run(input(),'cashier'),{code:'permission-denied'});
 for(const extra of [{amount:1.001},{date:'2026-02-31'},{subcategory:'Invalid'},{unit:'general'},{unit:'exhibition',categoryId:'ex',exhibitionId:'missing',subcategory:''}])await assert.rejects(run(input(extra)));
 assert.equal((await db.collection('expenses').get()).size,0);assert.equal((await db.collection('expenseSequences').get()).size,0);
});
test('atomic create exact replay with typed paid UPI metadata only; canonical exhibit and sequence',async()=>{
 const d=input(),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);assert.equal(r[0].id,r[1].id);assert.equal(r[0].expenseNo,'EXP-20261224-0001');
 const x=(await db.doc('expenses/'+r[0].id).get()).data();assert.equal(x.totalAmount,100.25);assert.equal(x.paidAmount,100.25);assert.equal(x.outstandingAmount,0);assert.equal(x.category,'Utilities');assert.equal(x.reviewStatus,'pending_review');assert.equal(x.paymentMode,'UPI');
 await assert.rejects(run({...d,form:{...d.form,amount:101}}),{code:'already-exists'});
 const ex=await run(input({unit:'exhibition',categoryId:'ex',subcategory:'',exhibitionId:'event'}));assert.equal(ex.expenseNo,'EXP-20261224-0002');assert.equal((await db.doc('expenses/'+ex.id).get()).data().exhibitionName,'Synthetic exhibition');
 assert.equal((await db.collection('journalEntries').get()).size,0);
});
test('edit reviewed version, preserve paise paid amount, block reviewed or taxed and paid-floor/status changes',async()=>{
 const stamp=Timestamp.fromMillis(10000),base={expenseNo:'EXP-SYN',expenseDate:form.date,businessUnit:'store',category:'Utilities',categoryId:'c',subcategory:'Power',totalAmount:100,paidAmount:50,outstandingAmount:50,paymentStatus:'partial',reviewStatus:'pending_review',createdAt:stamp,createdBy:'owner',gstRate:0,amountIncludesGst:true};
 for(const [id,extra] of [['edit',{}],['tax',{gstRate:5}],['approved',{reviewStatus:'approved'}],['paid',{paidAmount:100,outstandingAmount:0,paymentStatus:'paid'}]])await db.doc('expenses/'+id).set({...base,...extra});
 const edit=(id,amount=120)=>({requestId:randomUUID(),mode:'edit',expenseId:id,expected:{expenseNo:'EXP-SYN',version:{seconds:stamp.seconds,nanoseconds:stamp.nanoseconds}},form:{...form,amount}});
 await assert.rejects(run(edit('tax')),{code:'failed-precondition'});await assert.rejects(run(edit('approved')),{code:'failed-precondition'});await assert.rejects(run(edit('paid')),{code:'failed-precondition'});
 await assert.rejects(run(edit('edit',49.99)),{code:'failed-precondition'});
 const d=edit('edit',100.01),r=await Promise.all([run(d),run(d)]);assert.equal(r.filter(x=>!x.replayed).length,1);
 const e=(await db.doc('expenses/edit').get()).data();assert.equal(e.paidAmount,50);assert.equal(e.outstandingAmount,50.01);assert.equal(e.totalAmount,100.01);assert.equal(e.expenseNo,'EXP-SYN');assert.equal(e.createdBy,'owner');
 await assert.rejects(run({...d,requestId:randomUUID()}),{code:'failed-precondition'});
});
