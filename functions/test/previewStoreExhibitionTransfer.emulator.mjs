import {test,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
assert.match(process.env.FIRESTORE_EMULATOR_HOST??'',/^(127\.0\.0\.1|localhost):\d+$/);
const {previewTransfer}=await import('../lib/sales/previewStoreExhibitionTransfer.js');
initializeApp({projectId:'demo-sales-transfer-preview-'+randomUUID().slice(0,8)});
const db=getFirestore();after(()=>db.terminate());
const today='2026-12-24';
for(const [uid,role,status] of [['admin','super_admin','active'],['owner','owner','active'],['manager','manager','active'],['cashier','cashier','active'],['accounts','accounts','active'],['inactive','owner','inactive']])await db.doc('users/'+uid).set({role,status});
const event={eventName:'Synthetic event',status:'active',state:'Karnataka',venue:'Test venue',city:'Test city',pincode:'575002',startDate:'2026-12-20',endDate:'2026-12-25'};
const sale=(invoiceNo,saleDate='2026-12-22')=>({channel:'store',status:'completed',invoiceNo,saleDate,customerName:'Synthetic',customerMobile:'0000000000',total:100});
await db.doc('exhibitionEvents/e1').set(event);await db.doc('businessSettings/invoice').set({exhibitionInvoicePrefix:'EX-'});
await db.doc('sales/a').set(sale('INV-A','2026-12-21'));await db.doc('sales/b').set(sale('INV-B','2026-12-22'));await db.doc('sales/older').set(sale('INV-OLD','2026-03-31'));
const seq=db.doc('invoiceSequences/exhibition_2026_27');
const run=(ids,uid='admin')=>previewTransfer(db,uid,{saleIds:ids},today);
test('management role parity, rejects invalid input and protected financial reads for cashier',async()=>{
 await assert.rejects(previewTransfer(db,undefined,{saleIds:['a']},today),{code:'unauthenticated'});
 for(const uid of ['cashier','accounts','inactive','missing'])await assert.rejects(run(['a'],uid),{code:'permission-denied'});
 for(const ids of [[],['a','a'],['a/b'],Array.from({length:26},(_,i)=>String(i))])await assert.rejects(run(ids),{code:'invalid-argument'});
});
test('canonical event and ordered preview do not initialize sequence, edit invoices or create audit',async()=>{
 const before=(await db.doc('sales/a').get()).data();const result=await run(['b','a'],'manager');
 assert.equal(result.readOnly,true);assert.equal(result.financialYear,'2026-27');assert.equal(result.lastNumber,0);assert.equal(result.exhibition.id,'e1');
 assert.deepEqual(result.proposals,[{saleId:'a',invoiceNo:'INV-A',newInvoiceNo:'EX-2026-27/000001'},{saleId:'b',invoiceNo:'INV-B',newInvoiceNo:'EX-2026-27/000002'}]);
 assert.equal((await seq.get()).exists,false);assert.deepEqual((await db.doc('sales/a').get()).data(),before);assert.equal((await db.collection('salesEditHistory').get()).size,0);
});
test('rejects mixed FY, missing invoice, active event ambiguity and payment/return history',async()=>{
 await assert.rejects(run(['a','older']),{code:'failed-precondition'});await assert.rejects(run(['wrong']),{code:'failed-precondition'});
 await db.doc('exhibitionEvents/e2').set(event);await assert.rejects(run(['a']),{code:'failed-precondition'});await db.doc('exhibitionEvents/e2').update({status:'closed'});
 await db.doc('customerReceipts/r1').set({saleId:'a',amount:100});await assert.rejects(run(['a']),{code:'failed-precondition'});await db.doc('customerReceipts/r1').delete();
 await db.doc('salesReturns/r1').set({saleId:'a'});await assert.rejects(run(['a']),{code:'failed-precondition'});await db.doc('salesReturns/r1').delete();
});
test('sequence metadata, collision and newer sequence are rejected or reflected, no write',async()=>{
 await seq.set({series:'exhibition',financialYear:'2026-27',lastNumber:4});const a=await run(['a']);assert.equal(a.proposals[0].newInvoiceNo,'EX-2026-27/000005');
 await db.doc('sales/collision').set({channel:'exhibition',invoiceNo:'EX-2026-27/000005'});await assert.rejects(run(['a']),{code:'failed-precondition'});await db.doc('sales/collision').delete();
 await db.doc('sales/sequenceConflict').set({channel:'exhibition',invoiceNo:'EX-2026-27/000006',invoiceSequenceId:'exhibition_2026_27',invoiceSequenceNumber:6});await assert.rejects(run(['a']),{code:'failed-precondition'});await db.doc('sales/sequenceConflict').delete();
 assert.equal((await seq.get()).data().lastNumber,4);await seq.update({series:'store'});await assert.rejects(run(['a']),{code:'failed-precondition'});await seq.update({series:'exhibition'});
});
test('legacy active exhibition fallback respects India-date and refuses absent config',async()=>{
 await db.doc('exhibitionEvents/e1').update({status:'closed'});await assert.rejects(run(['a']),{code:'failed-precondition'});
 await db.doc('businessSettings/invoice').update({activeExhibition:{enabled:true,name:'Synthetic legacy',state:'Karnataka',startDate:'2026-12-20',endDate:'2026-12-25'}});
 assert.equal((await run(['a'],'owner')).exhibition.id,'settings_active_exhibition');
});
