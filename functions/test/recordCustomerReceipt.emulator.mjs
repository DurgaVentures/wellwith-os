import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8787');
const {recordCustomerReceipt}=await import('../lib/customers/recordCustomerReceipt.js');
initializeApp({projectId:'demo-cust-receipt-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
for(const [uid,role,status] of [['accounts','accounts','active'],['owner','owner','active'],['manager','manager','active'],['cashier','cashier','active'],['inactive','accounts','inactive']])await db.doc('users/'+uid).set({role,status});
await db.doc('customers/c1').set({name:'Synthetic Customer',mobile:'0000000000',status:'active'});
await db.doc('customers/c2').set({name:'Other Customer',status:'active'});
const sale={customerId:'c1',status:'completed',total:100,creditNoteAmount:10,paidAmount:20,balanceDue:70,netBalanceDue:70,paymentStatus:'partial',customerCreditBalance:0,paymentMode:'Credit',items:[{productId:'synthetic',quantity:1}]};
for(const id of ['a','b','c','d','e'])await db.doc('sales/'+id).set({...sale,invoiceNo:'INV-'+id});
await db.doc('sales/other').set({...sale,customerId:'c2'});
await db.doc('sales/broken').set({...sale,balanceDue:80});
await db.doc('sales/legacy').set({customerId:'c1',status:'completed',total:100,paymentMode:'Credit'});
await db.doc('customerReceipts/old').set({referenceNo:' Legacy Ref ',referenceNoNormalized:'LEGACYREF',receiptNo:'SYN-LEGACY'});
const run=(data,uid='accounts')=>recordCustomerReceipt.run({data,auth:uid?{uid}:undefined});
const input=(extra={})=>({customerId:'c1',saleId:'a',amount:20,paymentMode:'UPI',referenceNo:'SYN-'+randomUUID(),requestId:randomUUID(),...extra});
const get=async id=>(await db.doc('sales/'+id).get()).data();
test('reject invalid roles, incomplete payload, inconsistent balance and cross-customer invoice',async()=>{
 await assert.rejects(run(input(),''),{code:'unauthenticated'});
 for(const uid of ['cashier','inactive','missing'])await assert.rejects(run(input(),uid),{code:'permission-denied'});
 for(const d of [input({referenceNo:''}),input({amount:1.005}),input({amount:0}),input({paymentMode:'other'})])await assert.rejects(run(d),{code:'invalid-argument'});
 for(const d of [input({saleId:'other'}),input({saleId:'broken'}),input({amount:71})])await assert.rejects(run(d),{code:'failed-precondition'});
 assert.equal((await get('a')).paidAmount,20);assert.equal((await db.collection('customerReceipts').get()).size,1);
});
test('same request applies exactly once, preserves credit and items, manager authorized',async()=>{
 const d=input({amount:70}),rr=await Promise.all([run(d,'manager'),run(d,'manager')]);
 assert.equal(rr.filter(x=>!x.replayed).length,1);assert.equal(rr[0].receiptNo,rr[1].receiptNo);
 const a=await get('a');assert.equal(a.paidAmount,90);assert.equal(a.balanceDue,0);assert.equal(a.netBalanceDue,0);assert.equal(a.paymentStatus,'paid');assert.equal(a.creditNoteAmount,10);assert.deepEqual(a.items,sale.items);assert.equal(a.customerCreditBalance,0);
 const v=(await db.doc('customerReceipts/'+rr[0].receiptId).get()).data();assert.equal(v.customerName,'Synthetic Customer');assert.equal(v.amount,70);assert.equal(v.invoiceNo,'INV-a');
 await assert.rejects(run({...d,amount:1},'manager'),{code:'already-exists'});
 await assert.rejects(run(input({saleId:'b',referenceNo:d.referenceNo.toLowerCase().replace('-','- ')}),'owner'),{code:'already-exists'});
});
test('legacy normalized and concurrent references across different customers/invoices are globally unique',async()=>{
 await assert.rejects(run(input({saleId:'b',referenceNo:'legacy ref'})),{code:'already-exists'});
 const referenceNo='SHARED-SYNTHETIC';
 const rr=await Promise.allSettled([run(input({saleId:'b',referenceNo})),run(input({saleId:'c',referenceNo}),'owner')]);
 assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal(rr.filter(x=>x.status==='rejected'&&x.reason.code==='already-exists').length,1);
 assert.equal((await get('b')).paidAmount+(await get('c')).paidAmount,60);
});
test('concurrent cash receipts do not overpay; legacy credit invoice fallback supported',async()=>{
 const d=input({saleId:'d',paymentMode:'Cash',referenceNo:'',amount:50});
 const rr=await Promise.allSettled([run(d),run(input({saleId:'d',paymentMode:'Cash',referenceNo:'',amount:50}),'owner')]);assert.equal(rr.filter(x=>x.status==='fulfilled').length,1);assert.equal((await get('d')).balanceDue,20);
 const result=await run(input({saleId:'legacy',paymentMode:'Cash',referenceNo:'',amount:25}));assert.equal(result.saved,true);assert.equal((await get('legacy')).balanceDue,75);
});
